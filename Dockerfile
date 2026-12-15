FROM node:24-bookworm-slim AS frontend
WORKDIR /src/web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm test && npm run build

FROM golang:1.26.11-bookworm AS backend
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY web/assets.go ./web/
COPY --from=frontend /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -o /out/scangrader ./cmd/server

FROM alpine:3.25.0@sha256:69447917796609cfd4bc55d0e4989e311549510ca3c5ee4eb768e25dce5f78bc
RUN apk add --no-cache ca-certificates font-dejavu ghostscript 'dbus-libs>=1.16.6-r0' \
    && addgroup -S -g 10001 scangrader \
    && adduser -S -D -u 10001 -G scangrader scangrader \
    && install -d -o scangrader -g scangrader /data
COPY --from=backend /out/scangrader /usr/local/bin/scangrader
USER scangrader
ENV SG_ADDR=:8080 SG_DATA_DIR=/data
EXPOSE 8080
ENTRYPOINT ["scangrader"]
