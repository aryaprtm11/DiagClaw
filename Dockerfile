# Vite emits the same static files for both targets. Run npm natively once.
FROM --platform=$BUILDPLATFORM node:22-alpine AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

FROM golang:1.26-alpine AS backend
WORKDIR /build
RUN apk add --no-cache git
ARG GOPROXY="https://proxy.golang.org|direct"
COPY backend/go.mod backend/go.sum ./
RUN go mod download \
    || (sleep 3 && go mod download) \
    || (sleep 6 && go mod download)
COPY backend/ ./
RUN CGO_ENABLED=0 GOPROXY=off go build -mod=readonly -trimpath -o /diagram-ic .

FROM alpine:3.22
WORKDIR /app
COPY --from=backend /diagram-ic /usr/local/bin/diagram-ic
COPY --from=frontend /build/dist ./frontend
RUN adduser -S -u 10001 diagram && mkdir -p /data && chown diagram /data
USER diagram
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DIAGRAM_IC_FRONTEND_DIR=/app/frontend
ENV DIAGRAM_IC_STORAGE_DIR=/data
EXPOSE 3000
CMD ["diagram-ic"]
