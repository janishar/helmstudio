# Plan 59 phase 0: slim Linux box for SwiftShader stills and the bubblewrap check under OrbStack. Not the service image.
FROM python:3.14.10-slim-trixie
ENV PLAYWRIGHT_BROWSERS_PATH=/ms-playwright
RUN pip install --no-cache-dir playwright==1.64.1 psutil==7.2.2 \
 && playwright install --with-deps --only-shell chromium \
 && apt-get install -y --no-install-recommends bubblewrap ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && useradd -m code && useradd -M -s /usr/sbin/nologin job0 && useradd -M -s /usr/sbin/nologin job1
