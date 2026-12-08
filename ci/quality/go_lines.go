//go:build ignore

// Пересчёт coverprofile по строкам с исполняемыми операторами.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

type block struct {
	fromLine, fromColumn, toLine, toColumn int
	hit                                    bool
}

type fileLines struct {
	Lines   []int
	Covered []int
}

var record = regexp.MustCompile("^(.+):([0-9]+)\\.([0-9]+),([0-9]+)\\.([0-9]+) ([0-9]+) ([0-9]+)$")

func readProfile(path string, blocks map[string][]block) error {
	f, err := os.Open(path)
	if err != nil {
		return err
	}
	defer f.Close()
	sc := bufio.NewScanner(f)
	if !sc.Scan() || !strings.HasPrefix(sc.Text(), "mode: ") {
		return fmt.Errorf("нет заголовка coverprofile в %s", path)
	}
	for sc.Scan() {
		cols := record.FindStringSubmatch(sc.Text())
		if cols == nil {
			return fmt.Errorf("некорректная строка в %s", path)
		}
		var v [6]int
		for i, s := range cols[2:] {
			v[i], err = strconv.Atoi(s)
			if err != nil {
				return err
			}
		}
		if v[4] == 0 {
			continue
		}
		name := strings.TrimPrefix(cols[1], "scangrader/")
		blocks[name] = append(blocks[name], block{v[0], v[1], v[2], v[3], v[5] > 0})
	}
	return sc.Err()
}

func (b block) contains(p token.Position) bool {
	return (p.Line > b.fromLine || p.Line == b.fromLine && p.Column >= b.fromColumn) &&
		(p.Line < b.toLine || p.Line == b.toLine && p.Column < b.toColumn)
}

func inspectGo(name string, blocks []block) (fileLines, error) {
	fset := token.NewFileSet()
	tree, err := parser.ParseFile(fset, name, nil, 0)
	if err != nil {
		return fileLines{}, err
	}
	lines := map[int]bool{}
	ast.Inspect(tree, func(n ast.Node) bool {
		switch item := n.(type) {
		case *ast.BlockStmt, *ast.EmptyStmt, *ast.CaseClause, *ast.CommClause, *ast.LabeledStmt:
			return true
		case *ast.DeclStmt:
			// Для var с инициализацией используется исходная позиция оператора объявления.
			if d, ok := item.Decl.(*ast.GenDecl); !ok || d.Tok != token.VAR {
				return true
			}
		case ast.Stmt:
		default:
			return true
		}
		pos := fset.Position(n.Pos())
		executed := lines[pos.Line]
		for _, b := range blocks {
			if b.hit && b.contains(pos) {
				executed = true
				break
			}
		}
		lines[pos.Line] = executed
		return true
	})
	result := fileLines{Lines: []int{}, Covered: []int{}}
	for line, hit := range lines {
		result.Lines = append(result.Lines, line)
		if hit {
			result.Covered = append(result.Covered, line)
		}
	}
	sort.Ints(result.Lines)
	sort.Ints(result.Covered)
	return result, nil
}

func run() error {
	if len(os.Args) < 2 {
		return fmt.Errorf("укажите один или несколько coverprofile")
	}
	all := map[string][]block{}
	for _, arg := range os.Args[1:] {
		if err := readProfile(arg, all); err != nil {
			return err
		}
	}
	if len(all) == 0 {
		return fmt.Errorf("пустой профиль Go")
	}
	output := map[string]fileLines{}
	for _, root := range []string{"internal", "cmd", "web"} {
		err := filepath.WalkDir(root, func(name string, d fs.DirEntry, err error) error {
			if err != nil {
				return err
			}
			if d.IsDir() {
				if root == "web" && name != "web" {
					return fs.SkipDir
				}
				return nil
			}
			if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
				return nil
			}
			name = filepath.ToSlash(name)
			row, err := inspectGo(name, all[name])
			if err != nil {
				return err
			}
			output[name] = row
			return nil
		})
		if err != nil {
			return err
		}
	}
	for name := range all {
		if _, ok := output[name]; !ok {
			return fmt.Errorf("в профиле файл вне известной области: %s", name)
		}
	}
	return json.NewEncoder(os.Stdout).Encode(output)
}
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(2)
	}
}
