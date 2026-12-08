package ai

import (
	"context"
	"errors"
	"net"
	"net/http"
)

var (
	errQuota        = errors.New("исчерпан лимит внешнего сервиса")
	errUnavailable  = errors.New("сервис проверки недоступен")
	errUnreadable   = errors.New("не удалось прочитать страницу")
	errInvalidReply = errors.New("неверный формат ответа")
	errInvalidGrade = errors.New("недопустимая оценка")
)

func serviceFailure(status int) error {
	if status == http.StatusTooManyRequests {
		return errQuota
	}
	return errUnavailable
}

// ManualReason exposes a fixed explanation without model output or network details.
func ManualReason(err error) string {
	var netErr net.Error
	switch {
	case errors.Is(err, ErrNotConfigured):
		return "ИИ-проверка не настроена. Доступна ручная проверка."
	case errors.Is(err, context.DeadlineExceeded), errors.As(err, &netErr) && netErr.Timeout():
		return "Истекло время ожидания проверки. Проверьте PDF вручную."
	case errors.Is(err, errQuota):
		return "Исчерпан лимит обращений к сервису проверки. Проверьте PDF вручную."
	case errors.Is(err, errUnreadable), errors.Is(err, ErrNoPages):
		return "Не удалось прочитать решение на скане. Проверьте PDF вручную."
	case errors.Is(err, errInvalidReply):
		return "Сервис вернул ответ в неизвестном формате. Проверьте PDF вручную."
	case errors.Is(err, errInvalidGrade):
		return "Рекомендация содержит недопустимый балл или неполный комментарий. Проверьте PDF вручную."
	default:
		return "Сервис проверки недоступен. Проверьте PDF вручную."
	}
}
