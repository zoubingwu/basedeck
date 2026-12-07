package main

import (
	"flag"
	"fmt"
	"log"
	"os"

	"github.com/zoubingwu/basedeck/internal/desktop"
	"github.com/zoubingwu/basedeck/internal/storage"
)

var version = "0.34.1"

func main() {
	dir := flag.String("config-dir", os.Getenv("BASEDECK_CONFIG_DIR"), "Configuration directory")
	showVersion := flag.Bool("version", false, "Print version")
	flag.Parse()
	if *showVersion {
		fmt.Println(version)
		return
	}
	store, err := storage.Open(*dir)
	if err != nil {
		log.Fatal(err)
	}
	if err := desktop.Run(store, version); err != nil {
		log.Fatal(err)
	}
}
