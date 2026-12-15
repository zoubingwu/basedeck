package connectors

import (
	"context"
	"encoding/json"
	"errors"
	"regexp"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/model"
	"go.mongodb.org/mongo-driver/v2/bson"
	"go.mongodb.org/mongo-driver/v2/mongo"
	"go.mongodb.org/mongo-driver/v2/mongo/options"
)

type mongoBackend struct{ profile model.Connection }

func (mongoBackend) BrowseMode() string { return "document" }

func (c mongoBackend) database() (*mongo.Database, error) {
	name, uri := c.profile.String("dbName"), c.profile.String("mongoUri")
	if !validSegment(name) || uri == "" {
		return nil, errors.New("MongoDB requires a connection URI and database name")
	}
	opts := options.Client().ApplyURI(uri).SetServerSelectionTimeout(10 * time.Second).SetRetryWrites(false)
	if opts.Auth != nil && opts.Auth.AuthMechanism != "" && !strings.HasPrefix(opts.Auth.AuthMechanism, "SCRAM-") {
		return nil, errors.New("use MongoDB SCRAM credentials in the connection URI")
	}
	client, err := mongo.Connect(opts)
	if err != nil {
		return nil, errors.New("invalid MongoDB connection settings")
	}
	return client.Database(name), nil
}

// Driver diagnostics may contain server addresses or connection URI parameters.
func mongoFailure(ctx context.Context) error {
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return errors.New("MongoDB request failed. Check the URI, database and read permissions.")
}

func (c mongoBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	return c.Browse(ctx, CatalogRequest{})
}

func (c mongoBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	name := c.profile.String("dbName")
	if r.Parent == "" {
		if err := requireRoot(r); err != nil {
			return CatalogPage{}, err
		}
	} else if r.Parent != nodeID(name) || r.Cursor != "" || len(r.Search) > 1024 {
		return CatalogPage{}, errors.New("invalid MongoDB catalog request")
	}
	db, err := c.database()
	if err != nil {
		return CatalogPage{}, err
	}
	defer db.Client().Disconnect(ctx)
	filter := bson.D{}
	if r.Search != "" {
		filter = bson.D{{Key: "name", Value: bson.Regex{Pattern: regexp.QuoteMeta(r.Search), Options: "i"}}}
	}
	size := int32(CatalogSize + 1)
	if r.Parent == "" {
		size = 1
	}
	cur, err := db.ListCollections(ctx, filter, options.ListCollections().SetNameOnly(true).SetAuthorizedCollections(true).SetBatchSize(size))
	if err != nil {
		return CatalogPage{}, mongoFailure(ctx)
	}
	defer cur.Close(ctx)
	if r.Parent == "" {
		return catalogRoot(name), nil
	}
	page := CatalogPage{Items: []model.Node{}}
	for i := 0; cur.Next(ctx); i++ {
		if i < r.Offset {
			continue
		}
		if len(page.Items) == CatalogSize {
			page.HasMore = true
			page.NextOffset = i
			break
		}
		collection, ok := cur.Current.Lookup("name").StringValueOK()
		if !ok {
			return CatalogPage{}, errors.New("missing MongoDB collection name")
		}
		page.Items = append(page.Items, leaf(name, collection, "collection"))
	}
	if cur.Err() != nil {
		return CatalogPage{}, mongoFailure(ctx)
	}
	return page, nil
}

func (c mongoBackend) collection(e model.Entity) (*mongo.Collection, error) {
	if e.Kind != "collection" || e.Namespace != c.profile.String("dbName") || e.Name == "" || strings.ContainsRune(e.Name, 0) {
		return nil, errors.New("invalid MongoDB collection or database")
	}
	db, err := c.database()
	if err != nil {
		return nil, err
	}
	return db.Collection(e.Name), nil
}

func (c mongoBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	info := model.EntityInfo{Entity: e}
	col, err := c.collection(e)
	if err != nil {
		return info, err
	}
	defer col.Database().Client().Disconnect(ctx)
	cur, err := col.Indexes().List(ctx)
	if err != nil {
		return info, mongoFailure(ctx)
	}
	defer cur.Close(ctx)
	names := []string{}
	for cur.Next(ctx) {
		if len(names) == 100 {
			info.Warning = "Showing the first 100 indexes."
			break
		}
		if name, ok := cur.Current.Lookup("name").StringValueOK(); ok {
			names = append(names, name)
		}
	}
	if cur.Err() != nil {
		return info, mongoFailure(ctx)
	}
	info.Properties = map[string]string{"Collection": e.Name, "Database": e.Namespace, "Indexes": strings.Join(names, ", ")}
	return info, nil
}

func (c mongoBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	if r.Cursor != "" {
		return model.Page{}, errors.New("MongoDB uses offsets")
	}
	col, err := c.collection(r.Entity)
	if err != nil {
		return model.Page{}, err
	}
	defer col.Database().Client().Disconnect(ctx)
	cur, err := col.Find(ctx, bson.D{}, options.Find().SetSort(bson.D{{Key: "_id", Value: 1}}).SetSkip(int64(r.Offset)).SetLimit(int64(r.Limit+1)))
	if err != nil {
		return model.Page{}, mongoFailure(ctx)
	}
	defer cur.Close(ctx)
	b := documentPage(r.Limit)
	b.Offset = r.Offset
	for cur.Next(ctx) {
		doc, err := bson.MarshalExtJSON(cur.Current, false, false)
		if err != nil {
			return model.Page{}, errors.New("cannot encode MongoDB document")
		}
		id := cur.Current.Lookup("_id")
		label := id.String()
		if oid, ok := id.ObjectIDOK(); ok {
			label = oid.Hex()
		} else if value, ok := id.StringValueOK(); ok {
			label = value
		}
		if !b.addRow([]any{label, json.RawMessage(doc)}) {
			break
		}
	}
	if cur.Err() != nil {
		return model.Page{}, mongoFailure(ctx)
	}
	b.NextOffset += r.Offset
	return b.Page, nil
}
