"""The object store (S3 API: SeaweedFS in compose, S3 in the cloud). boto3 is sync, so calls run in a thread."""

import asyncio
import hashlib
import logging
import time

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError, HTTPClientError
from botocore.exceptions import ConnectionError as BotoConnectionError

import config

log = logging.getLogger("storage")

# alpha.18 row 4: a file upload retried on a transient error for about 2 min (seconds before each new attempt), from
# the file again: a storage restart mid-save (seaweedfs re-electing its leader) outlasts boto3's own retries
UPLOAD_BACKOFF = (5.0, 10.0, 20.0, 30.0, 30.0, 30.0)
THROTTLES = {"SlowDown", "Throttling", "ThrottlingException", "RequestTimeout", "TooManyRequestsException"}


def retryable(e: BaseException | None) -> bool:
    """Whether a failed upload may land on another try: a dropped or timed-out connection, a 5xx, a 429 or a
    throttle; never a refusal that stays (403, a missing bucket) or a local error. boto3's S3UploadFailedError is
    raised while handling the ClientError it came from, so the chain is walked."""
    while e is not None:
        if isinstance(e, (HTTPClientError, BotoConnectionError)):
            return True
        if isinstance(e, ClientError):
            status = e.response.get("ResponseMetadata", {}).get("HTTPStatusCode") or 0
            return status >= 500 or status == 429 or e.response.get("Error", {}).get("Code") in THROTTLES
        e = e.__cause__ or e.__context__
    return False


class Store:
    """Writes run outputs to and reads input images from the S3_BUCKET bucket."""

    def __init__(self) -> None:
        self.s3 = boto3.client(
            "s3",
            region_name=config.S3_REGION,
            endpoint_url=config.S3_ENDPOINT or None,
            aws_access_key_id=config.S3_ACCESS_KEY_ID or None,
            aws_secret_access_key=config.S3_SECRET_ACCESS_KEY or None,
            verify=config.S3_CA_FILE or None,  # https:// with the stack's own CA (a remote GPU host)
            # ponytail: path-style always (SeaweedFS needs it; AWS still serves it)
            config=Config(
                signature_version="s3v4",
                # alpha.11 row 7: 5 attempts, adaptive — a flaky link to a remote host backs off and retries
                # itself instead of dropping the upload
                retries={"max_attempts": 5, "mode": "adaptive"},
                s3={"addressing_style": "path"},
            ),
        )

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        """Upload `data` to `key`."""
        await asyncio.to_thread(
            self.s3.put_object,
            Bucket=config.S3_BUCKET,
            Key=key,
            Body=data,
            ContentType=content_type,
        )

    async def upload(self, key: str, path, content_type: str, stop=None) -> tuple[int, str]:
        """Stream the file at `path` to `key` from disk (multipart past 64 MiB, 64 MiB parts: a long export's reel
        uploads in parts, each part retried on its own, never held in memory and never past S3's 5 GB single-PUT
        cap): (bytes, the stored object's ETag). A transient failure (retryable) starts the whole file again after
        each UPLOAD_BACKOFF wait; the last one, a permanent one, or `stop()` true while waiting raises it."""
        from boto3.s3.transfer import TransferConfig

        def leftovers() -> None:
            """Abort this key's unfinished multipart uploads (a failed attempt's parts, GBs on a big export); best
            effort: an error leaves them."""
            try:
                r = self.s3.list_multipart_uploads(Bucket=config.S3_BUCKET, Prefix=key)
                for u in r.get("Uploads", []):
                    if u.get("Key") == key:
                        self.s3.abort_multipart_upload(Bucket=config.S3_BUCKET, Key=key, UploadId=u["UploadId"])
            except Exception:
                log.warning("could not abort the leftover parts of %s", key, exc_info=True)

        def send(retry: bool) -> tuple[int, str]:
            if retry:
                leftovers()
            self.s3.upload_file(str(path), config.S3_BUCKET, key, ExtraArgs={"ContentType": content_type},
                                Config=TransferConfig(multipart_threshold=64 << 20,
                                                      multipart_chunksize=64 << 20))  # fmt: skip
            head = self.s3.head_object(Bucket=config.S3_BUCKET, Key=key)
            if retry:
                leftovers()
            return head["ContentLength"], head["ETag"].strip('"')

        for n, wait in enumerate((*UPLOAD_BACKOFF, None)):
            try:
                return await asyncio.to_thread(send, n > 0)
            except Exception as e:
                if wait is None or not retryable(e) or (stop and stop()):
                    raise
                log.warning("upload of %s failed (%s); retrying in %g s", key, type(e).__name__, wait)
                end = time.monotonic() + wait
                while time.monotonic() < end:
                    if stop and stop():
                        raise
                    await asyncio.sleep(min(0.25, wait))

    async def get(self, key: str, limit: int, etag: str | None = None) -> bytes | None:
        """The object at `key` (at most limit + 1 bytes, so a larger one shows), or None when it is missing or, with
        `etag`, its ETag is another (the object was replaced)."""

        def read() -> bytes | None:
            match = {"IfMatch": f'"{etag}"'} if etag else {}
            try:
                r = self.s3.get_object(Bucket=config.S3_BUCKET, Key=key, **match)
            except ClientError as e:
                code = e.response.get("Error", {}).get("Code")
                if code in ("NoSuchKey", "404", "PreconditionFailed", "412"):
                    return None
                raise
            with r["Body"] as body:
                return body.read(limit + 1)

        return await asyncio.to_thread(read)

    async def download(self, key: str, dest, limit: int, stop=None) -> tuple[int, str] | None:
        """Stream the object at `key` into the file `dest` (at most limit + 1 bytes): (bytes, SHA-256 hex), or None
        when it is missing; `stop()` true ends it early (the caller checks why)."""

        def read() -> tuple[int, str] | None:
            try:
                r = self.s3.get_object(Bucket=config.S3_BUCKET, Key=key)
            except ClientError as e:
                if e.response.get("Error", {}).get("Code") in ("NoSuchKey", "404"):
                    return None
                raise
            h, n = hashlib.sha256(), 0
            with r["Body"] as body, open(dest, "wb") as f:
                while n <= limit and not (stop and stop()) and (chunk := body.read(min(1 << 22, limit + 1 - n))):
                    h.update(chunk)
                    f.write(chunk)
                    n += len(chunk)
            return n, h.hexdigest()

        return await asyncio.to_thread(read)

    async def delete(self, keys: list[str]) -> None:
        """Delete `keys` (at most 1000; a missing one is no error)."""
        if keys:
            r = await asyncio.to_thread(self.s3.delete_objects, Bucket=config.S3_BUCKET,
                                        Delete={"Objects": [{"Key": k} for k in keys], "Quiet": True})  # fmt: skip
            if errs := r.get("Errors"):
                raise OSError(f"{len(errs)} not deleted: {errs[0].get('Code')}")
