FROM python:3.12-slim
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 EDGE_DATA=/data OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && useradd --create-home --uid 10001 station \
    && mkdir -p /data && chown station:station /data
COPY pyproject.toml README.md ./
COPY src ./src
RUN python -m pip install --no-cache-dir .
USER station
EXPOSE 8002
HEALTHCHECK --interval=4s --timeout=3s --retries=12 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8002/healthz',timeout=2)"
ENTRYPOINT ["python","-m","uvicorn","--factory","--host","0.0.0.0","--port","8002"]
CMD ["edge_inspect.api:station"]
