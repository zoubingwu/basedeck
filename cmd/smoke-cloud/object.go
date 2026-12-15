package main

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

const accountID = "1234567890abcdef1234567890abcdef"

type objectFixture struct{ kind string }

func (f objectFixture) RoundTrip(r *http.Request) (*http.Response, error) {
	host := "store-assets.s3.us-east-1.amazonaws.com"
	path := r.URL.Path
	if f.kind == "r2" {
		host = accountID + ".r2.cloudflarestorage.com"
		path = strings.TrimPrefix(path, "/store-assets")
	}
	if r.URL.Host != host || !strings.Contains(r.Header.Get("Authorization"), "Credential=fixture/") {
		return nil, fmt.Errorf("incorrect signed endpoint %s", r.URL.Host)
	}
	headers := http.Header{}
	status := 200
	body := ""
	size := int64(0)
	switch {
	case r.URL.Query().Get("list-type") == "2":
		switch r.URL.Query().Get("prefix") {
		case "assets/":
			body = `<ListBucketResult><CommonPrefixes><Prefix>assets/data/</Prefix></CommonPrefixes></ListBucketResult>`
		case "assets/data/":
			body = `<ListBucketResult><Contents><Key>assets/data/summary.json</Key></Contents><IsTruncated>true</IsTruncated><NextContinuationToken>more+</NextContinuationToken></ListBucketResult>`
			if r.URL.Query().Get("continuation-token") == "more+" {
				body = `<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>`
			}
		default:
			return nil, fmt.Errorf("bad prefix")
		}
		size = int64(len(body))
	case path == "/assets/data/summary.json" && r.Method == "HEAD":
		size = 262146
		headers.Set("Content-Type", "application/octet-stream")
		headers.Set("ETag", `"demo"`)
	case path == "/assets/data/summary.json" && r.Method == "GET" && r.Header.Get("If-Match") == `"demo"`:
		status = 206
		switch r.Header.Get("Range") {
		case "bytes=0-262143":
			body = strings.Repeat("x", 262144)
		case "bytes=262144-262145":
			body = "\xff\x00"
		default:
			return nil, fmt.Errorf("bad byte range")
		}
		size = int64(len(body))
	default:
		return nil, fmt.Errorf("unexpected object request %s %s", r.Method, path)
	}
	headers.Set("Content-Length", strconv.FormatInt(size, 10))
	return &http.Response{StatusCode: status, ContentLength: size, Header: headers, Body: io.NopCloser(strings.NewReader(body)), Request: r}, nil
}

func checkObjects(ctx context.Context, kind string) {
	s := connectors.NewWithClient(&http.Client{Transport: objectFixture{kind}})
	defer s.Close()
	p := model.Connection{Kind: kind, Options: map[string]any{"region": "us-east-1", "accountId": accountID, "bucket": "store-assets", "prefix": "assets/", "accessKeyId": "fixture", "secretAccessKey": "fixture"}}
	roots, err := s.OpenCatalog(ctx, p)
	must(err)
	folders, err := s.Browse(ctx, p, connectors.CatalogRequest{Parent: roots.Items[0].ID})
	must(err)
	r := connectors.CatalogRequest{Parent: folders.Items[0].ID}
	files, err := s.Browse(ctx, p, r)
	must(err)
	check(files.HasMore && files.Items[0].Label == "summary.json", "object listing")
	r.Cursor = files.NextCursor
	more, err := s.Browse(ctx, p, r)
	must(err)
	check(!more.HasMore && len(more.Items) == 0, "object catalog continuation")
	e := *files.Items[0].Entity
	info, err := s.Inspect(ctx, p, e)
	must(err)
	check(info.Properties["Bytes"] == "262146", "object metadata")
	page, err := s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	must(err)
	check(page.NextOffset == 262144 && page.HasMore && page.Rows[0][0] == "utf-8", "text range")
	tail, err := s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1, Position: model.Position{Offset: page.NextOffset}})
	must(err)
	check(!tail.HasMore && tail.Rows[0][0] == "base64" && tail.Rows[0][1] == "/wA=", "binary range")
	e.Name = "private/config"
	_, err = s.Read(ctx, p, connectors.ReadRequest{Entity: e, Limit: 1})
	check(err != nil && strings.Contains(err.Error(), "outside"), "prefix boundary")
	fmt.Printf("PASS: %s signed listing, folders, cursor, metadata, byte ranges and prefix scope\n", kind)
}
