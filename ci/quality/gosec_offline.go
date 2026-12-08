//go:build ignore

// Необязательный офлайн-адаптер к публичному движку gosec v2.26.1.
// Сборка из локального дерева gosec описана в docs/quality/report.md.
package main

import (
	"encoding/json"
	"fmt"
	"io"
	"log"
	"os"

	"github.com/securego/gosec/v2"
	"github.com/securego/gosec/v2/analyzers"
	"github.com/securego/gosec/v2/rules"
)

func main() {
	a := gosec.NewAnalyzer(gosec.NewConfig(), false, false, false, 2, log.New(io.Discard, "", 0))
	a.LoadRules(rules.Generate(false).RulesInfo())
	a.LoadAnalyzers(analyzers.Generate(false).AnalyzersInfo())
	var packages []string
	for _, spec := range []string{"./cmd/...", "./internal/...", "./web"} {
		matches, err := gosec.PackagePaths(spec, nil)
		if err != nil {
			log.Fatal(err)
		}
		packages = append(packages, matches...)
	}
	if len(packages) == 0 {
		log.Fatal("нет Go-пакетов")
	}
	if err := a.Process(nil, packages...); err != nil {
		log.Fatal(err)
	}
	issues, stats, pkgErrors := a.Report()
	report := gosec.NewReportInfo(issues, stats, pkgErrors).WithVersion("v2.26.1")
	if err := json.NewEncoder(os.Stdout).Encode(report); err != nil {
		log.Fatal(err)
	}
	if len(pkgErrors) > 0 {
		fmt.Fprintln(os.Stderr, "не все пакеты удалось загрузить")
		os.Exit(2)
	}
}
