FROM golang:1.26-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/api ./cmd/api \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/migrate ./cmd/migrate \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/seed-samples ./cmd/seed-samples \
    && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/course-admin ./cmd/course-admin

FROM alpine:3.23
RUN apk add --no-cache ca-certificates tzdata \
    && addgroup -S app && adduser -S -G app app
WORKDIR /app
COPY --from=build /out/api /out/migrate /out/seed-samples /out/course-admin ./
USER app
ENV PORT=8080
EXPOSE 8080
CMD ["/app/api"]
