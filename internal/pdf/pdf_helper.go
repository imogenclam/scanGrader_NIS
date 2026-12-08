package pdf

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime/debug"
	"runtime/metrics"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/pdfcpu/pdfcpu/pkg/api"

	"scangrader/internal/safe"
)

// Присланные PDF разбирает дочерний процесс того же бинаря: нехватка памяти
// или фатальная ошибка pdfcpu убивают его, а не сервер с живыми лекциями.
const (
	pdfHelperEnv    = "SG_PDF_HELPER"
	pdfHelperMemEnv = "SG_PDF_HELPER_MEM"
	// код выхода помощника, превысившего память
	pdfHelperOOMExit = 3
)

// потолок памяти помощника, тесты уменьшают
var pdfHelperMem uint32 = 1536 << 20

// помощники для сдач и пометок; у фонового сжатия свой слот
var helperSlots = make(chan struct{}, 2)

// помощнику — только это, без ключей и паролей из окружения сервера
var helperEnvKeys = map[string]bool{"PATH": true, "TMPDIR": true, "TMP": true, "TEMP": true, "SYSTEMROOT": true, "GOCOVERDIR": true}

// бинарь без ServePDFHelper в начале main запускал бы сам себя по кругу
var helperServed atomic.Bool

// ServePDFHelper выполняет работу помощника и завершает процесс; в обычном запуске ничего не делает.
func ServePDFHelper() {
	helperServed.Store(true)
	op := os.Getenv(pdfHelperEnv) // rules:allow go-getenv — связь с процессом-помощником, не настройка
	if op == "" {
		return
	}
	limit := helperMemoryLimit(os.Getenv(pdfHelperMemEnv), helperMaxMemory(op)) // rules:allow go-getenv — передаёт родитель
	prepareHelperProcess(limit)
	// без HOME pdfcpu завёл бы папку настроек во временной
	api.DisableConfigDir()
	safe.Go("pdf-helper-memory", func() { watchHelperMemory(limit) })

	code := 2
	for _, name := range os.Args[1:] {
		if !filepath.IsLocal(name) || name == "." {
			os.Exit(code)
		}
	}
	switch op {
	case "shrink":
		if len(os.Args) == 3 {
			shrinkPDFImagesLocal(os.Args[1], os.Args[2])
			code = 0
		}
	case "check":
		if len(os.Args) == 2 {
			code = helperCheck(os.Args[1])
		}
	}
	os.Exit(code)
}

// Родитель передаёт открытый оригинал через stdin. При прямом запуске
// помощника именованный файл доступен только внутри рабочего каталога.
func openHelperInput(name string) (*os.File, error) {
	if name == "-" {
		return os.Stdin, nil
	}
	return os.OpenInRoot(".", name)
}

func helperMaxMemory(op string) uint32 {
	if op == "shrink" {
		return shrinkHelperMem
	}
	return pdfHelperMem
}

func helperMemoryLimit(raw string, ceiling uint32) uint32 {
	n, err := strconv.ParseUint(raw, 10, 32)
	if err != nil || n == 0 || n > uint64(ceiling) {
		return ceiling
	}
	return uint32(n)
}

func helperMemoryExceeded(used uint64, limit uint32) bool {
	return used > uint64(limit)
}

func watchHelperMemory(limit uint32) {
	debug.SetMemoryLimit(int64(limit) * 3 / 4)
	sample := []metrics.Sample{{Name: "/memory/classes/total:bytes"}}
	for {
		metrics.Read(sample)
		if helperMemoryExceeded(sample[0].Value.Uint64(), limit) {
			fmt.Fprintln(os.Stderr, "PDF-помощник: превышен предел памяти")
			os.Exit(pdfHelperOOMExit)
		}
		time.Sleep(5 * time.Millisecond)
	}
}

func helperEnv(op string) []string {
	env := []string{
		"GOMAXPROCS=1",
		pdfHelperEnv + "=" + op,
		pdfHelperMemEnv + "=" + strconv.FormatUint(uint64(helperMaxMemory(op)), 10),
	}
	for _, kv := range os.Environ() {
		if k, _, _ := strings.Cut(kv, "="); helperEnvKeys[strings.ToUpper(k)] {
			env = append(env, kv)
		}
	}
	return env
}

// runPDFHelper запускает помощника и возвращает его вывод; слот helperSlots берёт вызывающий
func runPDFHelper(ctx context.Context, op, src, dst string) (string, error) {
	if !helperServed.Load() {
		return "", errors.New("PDF-помощник: в main или TestMain не вызван ServePDFHelper")
	}
	// Каталоги и имена выбирает родитель при сохранении работы.
	dir := filepath.Dir(src)
	input, err := os.OpenInRoot(dir, filepath.Base(src))
	if err != nil {
		if op == "check" {
			return "", fmt.Errorf("%w: %w", errPDFUnreadable, err)
		}
		return "", err
	}
	defer input.Close()
	args := []string{"-"}
	if dst != "" {
		dir = filepath.Dir(dst)
		args = append(args, filepath.Base(dst))
	}
	cmd, err := helperCommand(ctx, args)
	if err != nil {
		return "", err
	}
	cmd.Env = helperEnv(op)
	cmd.Dir = dir
	cmd.Stdin = input
	var out bytes.Buffer
	cmd.Stdout = &out
	cmd.Stderr = os.Stderr
	err = cmd.Run()
	return out.String(), err
}
