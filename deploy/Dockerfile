# syntax=docker/dockerfile:1
FROM node:24-bookworm-slim AS build
WORKDIR /app/新工作台
COPY 新工作台/package.json 新工作台/package-lock.json ./
RUN npm ci
COPY 新工作台/ ./
COPY 系统/data/ /inputs/
COPY deploy/ /app/deploy/
RUN node scripts/project_release.mjs --source /inputs --data data --output /projected \
    && mkdir -p /app/系统 && mv /projected/source /app/系统/data \
    && cp -R /projected/data/. data/ \
    && node /app/deploy/check_data.mjs && npm run build
ARG GIT_COMMIT
RUN node /app/deploy/write_release.mjs "$GIT_COMMIT"

FROM node:24-bookworm-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && python3 -m venv /opt/geo
COPY 新工作台/tools/requirements-sentinel.txt /tmp/requirements-sentinel.txt
RUN /opt/geo/bin/pip install --no-cache-dir -r /tmp/requirements-sentinel.txt \
    && rm /tmp/requirements-sentinel.txt
WORKDIR /app/新工作台
COPY --from=build --chown=node:node /app/ /app/
RUN mkdir -p /var/lib/jinsha && chown node:node /var/lib/jinsha
ENV NODE_ENV=production JINSHA_GEO_PYTHON=/opt/geo/bin/python \
    JINSHA_WORKBENCH_STATE=/var/lib/jinsha/ecology-workflow.sqlite \
    JINSHA_WORKBENCH_RUNTIME=/var/lib/jinsha/live-data \
    JINSHA_AGENT_MODEL=off PYTHONDONTWRITEBYTECODE=1
USER node
EXPOSE 8732
HEALTHCHECK --interval=30s --timeout=10s --start-period=60s --retries=3 CMD ["node", "/app/deploy/healthcheck.mjs"]
CMD ["node", "/app/deploy/start.mjs"]
