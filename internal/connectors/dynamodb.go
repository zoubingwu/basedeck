package connectors

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/feature/dynamodb/attributevalue"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb"
	"github.com/aws/aws-sdk-go-v2/service/dynamodb/types"
	"github.com/zoubingwu/basedeck/internal/model"
)

type dynamoBackend struct {
	service *Service
	profile model.Connection
}

func (dynamoBackend) BrowseMode() string { return "keyValue" }

var awsRegion = regexp.MustCompile(`^[a-z0-9]+(-[a-z0-9]+)+-[0-9]+$`)
var tableName = regexp.MustCompile(`^[a-zA-Z0-9_.-]{3,255}$`)

func profileCredentials(p model.Connection) (aws.CredentialsProvider, error) {
	creds := aws.Credentials{AccessKeyID: p.String("accessKeyId"), SecretAccessKey: p.String("secretAccessKey"), SessionToken: p.String("sessionToken")}
	if !creds.HasKeys() {
		return nil, errors.New("enter an access key ID and secret access key")
	}
	return aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) { return creds, nil }), nil
}

func (c dynamoBackend) client() (*dynamodb.Client, error) {
	region := c.profile.String("region")
	if !awsRegion.MatchString(region) {
		return nil, errors.New("invalid AWS region")
	}
	if name := c.profile.String("dbName"); name != "" && !tableName.MatchString(name) {
		return nil, errors.New("invalid DynamoDB table name")
	}
	creds, err := profileCredentials(c.profile)
	if err != nil {
		return nil, err
	}
	return dynamodb.New(dynamodb.Options{Region: region, HTTPClient: c.service.client, Credentials: creds}), nil
}

func (c dynamoBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	return c.Browse(ctx, CatalogRequest{})
}

func (c dynamoBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	region, pinned := c.profile.String("region"), c.profile.String("dbName")
	if r.Parent == "" {
		if err := requireRoot(r); err != nil {
			return CatalogPage{}, err
		}
	} else if r.Parent != nodeID(region) || r.Offset != 0 || r.Cursor != "" && (pinned != "" || !tableName.MatchString(r.Cursor)) {
		return CatalogPage{}, errors.New("invalid DynamoDB region or catalog position")
	}
	api, err := c.client()
	if err != nil {
		return CatalogPage{}, err
	}
	page := CatalogPage{Items: []model.Node{}}
	names := []string{pinned}
	if pinned != "" {
		if _, err = api.DescribeTable(ctx, &dynamodb.DescribeTableInput{TableName: &pinned}); err != nil {
			return page, errors.New("cannot describe the configured DynamoDB table")
		}
	} else {
		in := &dynamodb.ListTablesInput{Limit: aws.Int32(100)}
		if r.Parent == "" {
			in.Limit = aws.Int32(1)
		}
		if r.Cursor != "" {
			in.ExclusiveStartTableName = &r.Cursor
		}
		out, err := api.ListTables(ctx, in)
		if err != nil {
			return page, errors.New("cannot list DynamoDB tables. Check region and ListTables permission")
		}
		names = out.TableNames
		page.NextCursor = aws.ToString(out.LastEvaluatedTableName)
		page.HasMore = page.NextCursor != ""
	}
	if r.Parent == "" {
		return catalogRoot(region), nil
	}
	for _, name := range names {
		if strings.Contains(strings.ToLower(name), strings.ToLower(r.Search)) {
			page.Items = append(page.Items, leaf(region, name, "table"))
		}
	}
	return page, nil
}

func (c dynamoBackend) table(ctx context.Context, e model.Entity) (*dynamodb.Client, *types.TableDescription, error) {
	pinned := c.profile.String("dbName")
	if e.Kind != "table" || e.Namespace != c.profile.String("region") || !tableName.MatchString(e.Name) || pinned != "" && pinned != e.Name {
		return nil, nil, errors.New("table is outside this DynamoDB connection")
	}
	api, err := c.client()
	if err != nil {
		return nil, nil, err
	}
	out, err := api.DescribeTable(ctx, &dynamodb.DescribeTableInput{TableName: &e.Name})
	if err != nil || out.Table == nil || len(out.Table.KeySchema) == 0 {
		return nil, nil, errors.New("could not describe DynamoDB table or key schema")
	}
	return api, out.Table, nil
}

func (c dynamoBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	_, table, err := c.table(ctx, e)
	if err != nil {
		return model.EntityInfo{}, err
	}
	props := map[string]string{"Table": e.Name, "Region": e.Namespace, "Status": string(table.TableStatus)}
	for _, k := range table.KeySchema {
		label := "Partition key"
		if k.KeyType == types.KeyTypeRange {
			label = "Sort key"
		}
		props[label] = aws.ToString(k.AttributeName)
	}
	return model.EntityInfo{Entity: e, Properties: props}, nil
}

func (c dynamoBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	if r.Offset != 0 || len(r.Cursor) > 32768 {
		return model.Page{}, errors.New("DynamoDB scans use a cursor")
	}
	api, table, err := c.table(ctx, r.Entity)
	if err != nil {
		return model.Page{}, err
	}
	in := &dynamodb.ScanInput{TableName: &r.Entity.Name, Limit: aws.Int32(int32(r.Limit))}
	if r.Cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(r.Cursor)
		if err != nil {
			return model.Page{}, errors.New("invalid DynamoDB cursor")
		}
		in.ExclusiveStartKey, err = attributevalue.UnmarshalMapJSON(raw)
		if err != nil || len(in.ExclusiveStartKey) == 0 {
			return model.Page{}, errors.New("invalid DynamoDB continuation key")
		}
	}
	out, err := api.Scan(ctx, in)
	if err != nil {
		return model.Page{}, errors.New("DynamoDB scan failed. Check read permissions and cursor")
	}
	b := pageBuffer{Page: model.Page{Rows: [][]any{}}, limit: r.Limit}
	for _, k := range table.KeySchema {
		b.Columns = append(b.Columns, aws.ToString(k.AttributeName))
	}
	b.Columns = append(b.Columns, "Item")
	next := out.LastEvaluatedKey
	var last map[string]types.AttributeValue
	for _, item := range out.Items {
		raw, err := attributevalue.MarshalMapJSON(item)
		if err != nil {
			return model.Page{}, errors.New("could not encode DynamoDB item")
		}
		key := map[string]types.AttributeValue{}
		row := []any{}
		for _, k := range table.KeySchema {
			name := aws.ToString(k.AttributeName)
			key[name] = item[name]
			switch v := item[name].(type) {
			case *types.AttributeValueMemberS:
				row = append(row, v.Value)
			case *types.AttributeValueMemberN:
				row = append(row, v.Value)
			case *types.AttributeValueMemberB:
				row = append(row, "base64:"+base64.StdEncoding.EncodeToString(v.Value))
			default:
				return model.Page{}, errors.New("missing DynamoDB primary key")
			}
		}
		if !b.addRow(append(row, json.RawMessage(raw))) {
			next = last
			if last == nil {
				next = key
			}
			break
		}
		last = key
	}
	b.HasMore = len(next) > 0
	b.NextOffset = 0
	if b.HasMore {
		raw, err := attributevalue.MarshalMapJSON(next)
		if err != nil {
			return model.Page{}, errors.New("could not encode DynamoDB continuation key")
		}
		b.NextCursor = base64.RawURLEncoding.EncodeToString(raw)
	}
	return b.Page, nil
}
