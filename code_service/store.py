"""The object store (S3 API: SeaweedFS in compose), identity `code`: get and put under u/*/code/* only. boto3 is sync,
so calls run in a thread."""

import asyncio
from pathlib import Path

import boto3
from boto3.s3.transfer import TransferConfig
from botocore.config import Config

import config

MULTIPART = 16 << 20  # a bundle above 16 MB goes up in 16 MB parts (plan 59)


class Store:
    def __init__(self) -> None:
        self.s3 = boto3.client(
            "s3",
            region_name=config.S3_REGION,
            endpoint_url=config.S3_ENDPOINT or None,
            aws_access_key_id=config.S3_ACCESS_KEY_ID or None,
            aws_secret_access_key=config.S3_SECRET_ACCESS_KEY or None,
            config=Config(
                signature_version="s3v4",
                retries={"max_attempts": 5, "mode": "adaptive"},
                s3={"addressing_style": "path"},
            ),
        )

    async def fetch(self, key: str, path: Path, limit: int) -> int:
        """The object at key into path (at most limit bytes, else ValueError); its size."""

        def get() -> int:
            head = self.s3.head_object(Bucket=config.S3_BUCKET, Key=key)
            if head["ContentLength"] > limit:
                raise ValueError(f"{key}: over {limit >> 20} MB")
            self.s3.download_file(config.S3_BUCKET, key, str(path))
            return head["ContentLength"]

        return await asyncio.to_thread(get)

    async def put(self, key: str, data: bytes, content_type: str) -> None:
        await asyncio.to_thread(
            self.s3.put_object, Bucket=config.S3_BUCKET, Key=key, Body=data, ContentType=content_type
        )

    async def upload(self, key: str, path: Path, content_type: str) -> None:
        tc = TransferConfig(multipart_threshold=MULTIPART, multipart_chunksize=MULTIPART)
        await asyncio.to_thread(
            self.s3.upload_file, str(path), config.S3_BUCKET, key, ExtraArgs={"ContentType": content_type}, Config=tc
        )
