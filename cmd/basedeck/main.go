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

var version = "0.34.4"

func main() {
	dir := flag.String("config-dir", os.Getenv("BASEDECK_CONFIG_DIR"), "Configuration directory")
	showVersion := flag.Bool("version", false, "Print version")
	stdio := flag.Bool("mcp-stdio", false, "Serve read-only MCP tools on stdin and stdout")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	store, err := storage.Open(*dir)
	if err != nil {
		log.Fatal(err)
	}
	if *stdio {
		if err := mcpserver.RunStdio(context.Background(), store, version); err != nil {
			log.Fatal(err)
		}
		return
	}
	if err := desktop.Run(store, version); err != nil {
		log.Fatal(err)
	}
}
