package server

import (
	"crypto/rand"
	"log/slog"
	"net/http"
	"time"
)

type accessResponse struct {
	http.ResponseWriter
	status int
}

func (w *accessResponse) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (w *accessResponse) WriteHeader(code int) {
	if w.status != 0 {
		return
	}
	if code >= 200 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *accessResponse) Write(p []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(p)
}

func observeHTTP(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestID := rand.Text()
		started := time.Now()
		writer := &accessResponse{ResponseWriter: w}
		w.Header().Set("X-Request-ID", requestID)
		next.ServeHTTP(writer, r)
		if writer.status == 0 {
			writer.status = http.StatusOK
		}
		slog.Info("http", "request_id", requestID, "route", r.Pattern, "status", writer.status,
			"duration_ms", time.Since(started).Milliseconds())
	})
}
