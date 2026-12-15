package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"

	"github.com/zoubingwu/basedeck/internal/desktop"
	"github.com/zoubingwu/basedeck/internal/mcpserver"
	"github.com/zoubingwu/basedeck/internal/storage"
)

var version = "0.39.0"

var openDesktopStore = func(dir string) (*storage.Store, func(), error) {
	store, err := storage.Open(dir)
	return store, func() {}, err
}

func main() {
	dir := flag.String("config-dir", os.Getenv("BASEDECK_CONFIG_DIR"), "Configuration directory")
	showVersion := flag.Bool("version", false, "Print version")
	stdio := flag.Bool("mcp-stdio", false, "Serve MCP tools on stdin and stdout")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	if *stdio {
		store, err := storage.Open(*dir)
		if err != nil {
			log.Fatal(err)
		}
		if err := mcpserver.RunStdio(context.Background(), store, version); err != nil {
			log.Fatal(err)
		}
		return
	}
	store, cleanup, err := openDesktopStore(*dir)
	if err != nil {
		log.Fatal(err)
	}
	err = desktop.Run(store, version)
	cleanup()
	if err != nil {
		log.Fatal(err)
	}
}
