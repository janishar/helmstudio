"""Store.upload's retries (alpha.18 row 4): a storage restart mid-save fails the upload a few times, then it lands."""

import asyncio
import time

import pytest
from boto3.exceptions import S3UploadFailedError
from botocore.exceptions import ClientError, EndpointConnectionError

import storage
from storage import Store


class FlakyS3:
    """upload_file fails `fails` times with `error`, then stores the file's bytes; head_object answers them."""

    def __init__(self, fails: int, error: Exception) -> None:
        self.fails, self.error, self.tries, self.objects = fails, error, 0, {}
        self.uploads, self.aborted = {}, []  # unfinished multipart uploads: id → key

    def list_multipart_uploads(self, Bucket, Prefix):
        return {"Uploads": [{"Key": k, "UploadId": i} for i, k in self.uploads.items() if k.startswith(Prefix)]}

    def abort_multipart_upload(self, Bucket, Key, UploadId):
        self.aborted.append((Key, UploadId))
        del self.uploads[UploadId]

    def upload_file(self, filename, bucket, key, ExtraArgs=None, Config=None):
        self.tries += 1
        if self.tries <= self.fails:
            self.uploads[f"up{self.tries}"] = key  # a failed attempt leaves its parts
            self.uploads[f"other{self.tries}"] = key + ".other"  # another key under the same prefix: kept
            raise self.error
        with open(filename, "rb") as f:  # read again from the file on every try
            self.objects[key] = f.read()

    def head_object(self, Bucket, Key):
        return {"ContentLength": len(self.objects[Key]), "ETag": '"e"'}


def store(s3) -> Store:
    st = Store.__new__(Store)
    st.s3 = s3
    return st


def denied() -> S3UploadFailedError:
    try:
        raise ClientError({"Error": {"Code": "AccessDenied"}, "ResponseMetadata": {"HTTPStatusCode": 403}}, "PutObject")
    except ClientError:
        try:
            raise S3UploadFailedError("Failed to upload")
        except S3UploadFailedError as e:
            return e


@pytest.fixture(autouse=True)
def fast(monkeypatch):
    monkeypatch.setattr(storage, "UPLOAD_BACKOFF", (0.01,) * 6)


async def test_fails_twice_then_lands(tmp_path):
    f = tmp_path / "export.mp4"
    f.write_bytes(b"x" * 1000)
    s3 = FlakyS3(2, EndpointConnectionError(endpoint_url="http://seaweedfs:8333"))
    assert await store(s3).upload("u/a/exports/j/export.mp4", f, "video/mp4") == (1000, "e")
    assert s3.tries == 3 and s3.objects["u/a/exports/j/export.mp4"] == b"x" * 1000
    key = "u/a/exports/j/export.mp4"
    assert sorted(s3.aborted) == [(key, "up1"), (key, "up2")]  # each failed attempt's parts aborted
    assert set(s3.uploads) == {"other1", "other2"}


async def test_gives_up_after_the_window(tmp_path):
    f = tmp_path / "export.mp4"
    f.write_bytes(b"x")
    s3 = FlakyS3(99, EndpointConnectionError(endpoint_url="http://seaweedfs:8333"))
    with pytest.raises(EndpointConnectionError):
        await store(s3).upload("k", f, "video/mp4")
    assert s3.tries == len(storage.UPLOAD_BACKOFF) + 1


async def test_a_refusal_fails_at_once(tmp_path):
    f = tmp_path / "export.mp4"
    f.write_bytes(b"x")
    s3 = FlakyS3(99, denied())
    with pytest.raises(S3UploadFailedError):
        await store(s3).upload("k", f, "video/mp4")
    assert s3.tries == 1


async def test_a_stop_ends_the_wait(tmp_path, monkeypatch):
    monkeypatch.setattr(storage, "UPLOAD_BACKOFF", (30.0,) * 6)
    f = tmp_path / "export.mp4"
    f.write_bytes(b"x")
    s3 = FlakyS3(99, EndpointConnectionError(endpoint_url="http://seaweedfs:8333"))
    cancel = asyncio.Event()
    asyncio.get_running_loop().call_later(0.1, cancel.set)  # a cancel while it waits 30 s
    t = time.monotonic()
    with pytest.raises(EndpointConnectionError):
        await store(s3).upload("k", f, "video/mp4", stop=cancel.is_set)
    assert s3.tries == 1 and time.monotonic() - t < 5
