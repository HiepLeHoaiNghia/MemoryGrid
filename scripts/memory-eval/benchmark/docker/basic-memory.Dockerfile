# Basic Memory, the PyPI package version pinned below. (On 2026-12-12 its MCP server called itself "Basic Memory 4.2.6"; that number is
# what the server reports, not the version of the package.) Pinned so the benchmark can be repeated.
FROM python:3.12-slim
ENV HOME=/home/bench PATH=/home/bench/.local/bin:$PATH UV_LINK_MODE=copy
RUN useradd -m -d /home/bench bench && pip install --no-cache-dir uv==0.5.11
USER bench
RUN uv tool install basic-memory==1.1.0
WORKDIR /home/bench
