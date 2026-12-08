package pdf

import (
	"errors"
	"math"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestPDFHelperRequiresLocalNames(t *testing.T) {
	path := assignmentScan(t, studentScan(t, true))
	for _, name := range []string{filepath.Base(path), path} {
		cmd, err := helperCommand(t.Context(), []string{name})
		if err != nil {
			t.Fatal(err)
		}
		cmd.Dir = filepath.Dir(path)
		cmd.Env = helperEnv("check")
		out, err := cmd.CombinedOutput()
		if name == path {
			var exit *exec.ExitError
			if !errors.As(err, &exit) || exit.ExitCode() != 2 {
				t.Fatalf("абсолютное имя файла: код %v, вывод %q", err, out)
			}
			continue
		}
		rep, parseErr := parseReport(string(out))
		if err != nil || parseErr != nil || rep.Pages != 1 || rep.ImagePages != 1 {
			t.Fatalf("локальное имя файла: код %v, вывод %q", err, out)
		}
	}
}

func TestPDFHelperReportsUnreadableInput(t *testing.T) {
	_, err := checkPDFInHelper(t.Context(), filepath.Join(t.TempDir(), "absent.pdf"))
	if !errors.Is(err, errPDFUnreadable) {
		t.Fatalf("ожидали ошибку чтения PDF, получили %v", err)
	}
}

func TestPDFHelperMemoryLimit(t *testing.T) {
	const ceiling = 768 << 20
	for _, tc := range []struct {
		raw  string
		want uint32
	}{
		{"1048576", 1048576},
		{"805306368", ceiling},
		{"805306369", ceiling},
		{"0", ceiling},
		{"-1", ceiling},
		{"18446744073709551615", ceiling},
	} {
		if got := helperMemoryLimit(tc.raw, ceiling); got != tc.want {
			t.Errorf("предел для %q = %d, ожидали %d", tc.raw, got, tc.want)
		}
	}
}

func TestPDFHelperMemoryWatchdogBoundary(t *testing.T) {
	const limit = 768 << 20
	for _, tc := range []struct {
		used uint64
		stop bool
	}{{limit - 1, false}, {limit, false}, {limit + 1, true}, {math.MaxUint64, true}} {
		if got := helperMemoryExceeded(tc.used, limit); got != tc.stop {
			t.Errorf("занято %d байт, остановка = %t, ожидали %t", tc.used, got, tc.stop)
		}
	}
}
