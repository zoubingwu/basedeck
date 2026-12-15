package connectors

import (
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/zoubingwu/basedeck/internal/model"
)

const objectChunk = 256 << 10

var bucketName = regexp.MustCompile(`^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$`)
var r2Account = regexp.MustCompile(`^[0-9a-fA-F]{32}$`)

type objectBackend struct {
	service *Service
	profile model.Connection
}

func (objectBackend) BrowseMode() string { return "object" }

func (c objectBackend) client() (*s3.Client, error) {
	bucket := c.profile.String("bucket")
	if !bucketName.MatchString(bucket) || strings.Contains(bucket, "..") {
		return nil, errors.New("enter a valid bucket name")
	}
	creds, err := profileCredentials(c.profile)
	if err != nil {
		return nil, err
	}
	opts := s3.Options{Region: c.profile.String("region"), Credentials: creds, HTTPClient: c.service.client}
	if c.profile.Kind == "r2" {
		account := c.profile.String("accountId")
		if !r2Account.MatchString(account) {
			return nil, errors.New("enter the 32-character Cloudflare account ID")
		}
		opts.Region = "auto"
		opts.BaseEndpoint = aws.String("https://" + account + ".r2.cloudflarestorage.com")
		opts.UsePathStyle = true
	} else if !awsRegion.MatchString(opts.Region) {
		return nil, errors.New("invalid AWS region")
	}
	return s3.New(opts), nil
}

func (c objectBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	return c.Browse(ctx, CatalogRequest{})
}

func (c objectBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	bucket, base := c.profile.String("bucket"), c.profile.String("prefix")
	root := catalogRoot(bucket)
	parent := root.Items[0].ID
	prefix := base
	if r.Parent == "" {
		if err := requireRoot(r); err != nil {
			return CatalogPage{}, err
		}
	} else {
		if r.Offset != 0 {
			return CatalogPage{}, errors.New("object listings use cursors")
		}
		if r.Parent != parent {
			suffix, ok := strings.CutPrefix(r.Parent, parent+"/prefix/")
			value, err := decodeNode(suffix)
			if !ok || err != nil || !strings.HasPrefix(value, base) || !strings.HasSuffix(value, "/") || len(value) > 1024 {
				return CatalogPage{}, errors.New("invalid bucket or folder")
			}
			prefix = value
		}
	}
	api, err := c.client()
	if err != nil {
		return CatalogPage{}, err
	}
	in := &s3.ListObjectsV2Input{Bucket: &bucket, Prefix: &prefix, MaxKeys: aws.Int32(CatalogSize)}
	if r.Parent == "" {
		in.MaxKeys = aws.Int32(1)
	}
	if r.Search == "" {
		in.Delimiter = aws.String("/")
	}
	if r.Cursor != "" {
		in.ContinuationToken = &r.Cursor
	}
	result, err := api.ListObjectsV2(ctx, in)
	if err != nil {
		return CatalogPage{}, errors.New("cannot list objects. Check bucket, region, prefix and list permissions")
	}
	if r.Parent == "" {
		if base != "" {
			root.Items[0].Label += "/" + base
		}
		return root, nil
	}
	next := aws.ToString(result.NextContinuationToken)
	page := CatalogPage{Items: []model.Node{}, NextCursor: next, HasMore: next != ""}
	for _, folder := range result.CommonPrefixes {
		name := aws.ToString(folder.Prefix)
		if !strings.HasPrefix(name, prefix) || name == prefix {
			continue
		}
		label := strings.TrimSuffix(strings.TrimPrefix(name, prefix), "/")
		if label == "" {
			label = "/"
		}
		page.Items = append(page.Items, model.Node{ID: parent + "/prefix/" + nodeID(name), Label: label, Branch: true})
	}
	for _, obj := range result.Contents {
		name := aws.ToString(obj.Key)
		if !strings.HasPrefix(name, prefix) || name == prefix && strings.HasSuffix(name, "/") || !strings.Contains(name, r.Search) {
			continue
		}
		n := leaf(bucket, name, "object")
		n.Label = strings.TrimPrefix(name, prefix)
		if n.Label == "" {
			n.Label = name
		}
		page.Items = append(page.Items, n)
	}
	return page, nil
}

func (c objectBackend) head(ctx context.Context, e model.Entity) (*s3.Client, *s3.HeadObjectOutput, error) {
	if e.Kind != "object" || e.Namespace != c.profile.String("bucket") || e.Name == "" || len(e.Name) > 1024 || !strings.HasPrefix(e.Name, c.profile.String("prefix")) {
		return nil, nil, errors.New("object is outside this bucket or prefix")
	}
	api, err := c.client()
	if err != nil {
		return nil, nil, err
	}
	out, err := api.HeadObject(ctx, &s3.HeadObjectInput{Bucket: &e.Namespace, Key: &e.Name})
	if err != nil || out.ContentLength == nil || *out.ContentLength < 0 {
		return nil, nil, errors.New("cannot inspect object. Check the key and read permissions")
	}
	return api, out, nil
}

func (c objectBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	_, out, err := c.head(ctx, e)
	if err != nil {
		return model.EntityInfo{}, err
	}
	props := map[string]string{"Bucket": e.Namespace, "Key": e.Name, "Bytes": strconv.FormatInt(*out.ContentLength, 10), "Content type": aws.ToString(out.ContentType), "ETag": aws.ToString(out.ETag)}
	if out.LastModified != nil {
		props["Last modified"] = out.LastModified.UTC().Format(time.RFC3339)
	}
	return model.EntityInfo{Entity: e, Properties: props}, nil
}

func (c objectBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	if r.Cursor != "" {
		return model.Page{}, errors.New("object previews use byte offsets")
	}
	e := r.Entity
	api, head, err := c.head(ctx, e)
	if err != nil {
		return model.Page{}, err
	}
	size := *head.ContentLength
	start := int64(r.Offset)
	if start > size {
		return model.Page{}, errors.New("offset exceeds object size")
	}
	page := model.Page{Columns: []string{"Encoding", "Content"}, Rows: [][]any{}, Offset: r.Offset, NextOffset: r.Offset}
	if start == size {
		return page, nil
	}
	length := min(int64(objectChunk), size-start)
	input := &s3.GetObjectInput{Bucket: &e.Namespace, Key: &e.Name, IfMatch: head.ETag, Range: aws.String(fmt.Sprintf("bytes=%d-%d", start, start+length-1))}
	out, err := api.GetObject(ctx, input)
	if err != nil {
		return model.Page{}, errors.New("could not read object range. Refresh and retry")
	}
	defer out.Body.Close()
	data, err := io.ReadAll(io.LimitReader(out.Body, length+1))
	if err != nil || int64(len(data)) != length {
		return model.Page{}, errors.New("unexpected object range length")
	}
	encoding, value := "utf-8", string(data)
	if !utf8.Valid(data) || strings.IndexByte(value, 0) >= 0 {
		encoding, value = "base64", base64.StdEncoding.EncodeToString(data)
	}
	page.Rows = append(page.Rows, []any{encoding, value})
	page.NextOffset += len(data)
	page.HasMore = int64(page.NextOffset) < size
	return page, nil
}
