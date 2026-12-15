package connectors

import (
	"context"
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"

	"github.com/zoubingwu/basedeck/internal/model"
)

type firestoreBackend struct {
	service *Service
	profile model.Connection
}

func (firestoreBackend) BrowseMode() string { return "document" }

func (c firestoreBackend) location() (string, string, error) {
	project, db := c.profile.String("projectId"), c.profile.String("databaseId")
	if db == "" {
		db = "(default)"
	}
	if !validSegment(project) || !validSegment(db) {
		return "", "", errors.New("invalid Firestore project or database")
	}
	return db, "/projects/" + esc(project) + "/databases/" + esc(db) + "/documents", nil
}

func (c firestoreBackend) collections(ctx context.Context, cursor string, size int) ([]string, string, error) {
	_, path, err := c.location()
	if err != nil {
		return nil, "", err
	}
	var out struct {
		CollectionIDs []string
		NextPageToken string
	}
	err = c.service.request(ctx, c.profile, http.MethodPost, path+":listCollectionIds", map[string]any{"pageSize": size, "pageToken": cursor}, &out)
	if err != nil {
		return nil, "", errors.New("could not list Firestore collections. Check project, database and service account access")
	}
	return out.CollectionIDs, out.NextPageToken, nil
}

func (c firestoreBackend) OpenCatalog(ctx context.Context) (CatalogPage, error) {
	return c.Browse(ctx, CatalogRequest{})
}

func (c firestoreBackend) Browse(ctx context.Context, r CatalogRequest) (CatalogPage, error) {
	db, _, err := c.location()
	if err != nil {
		return CatalogPage{}, err
	}
	if r.Parent == "" {
		if err := requireRoot(r); err != nil {
			return CatalogPage{}, err
		}
		if _, _, err := c.collections(ctx, "", 1); err != nil {
			return CatalogPage{}, err
		}
		return catalogRoot(db), nil
	}
	if r.Parent != nodeID(db) || r.Offset != 0 {
		return CatalogPage{}, errors.New("invalid Firestore database or position")
	}
	names, next, err := c.collections(ctx, r.Cursor, CatalogSize)
	if err != nil {
		return CatalogPage{}, err
	}
	page := CatalogPage{Items: []model.Node{}, NextCursor: next, HasMore: next != ""}
	for _, name := range names {
		if strings.Contains(strings.ToLower(name), strings.ToLower(r.Search)) {
			page.Items = append(page.Items, leaf(db, name, "collection"))
		}
	}
	return page, nil
}

func (c firestoreBackend) path(e model.Entity) (string, error) {
	db, path, err := c.location()
	if err != nil {
		return "", err
	}
	if e.Namespace != db || e.Kind != "collection" || !validSegment(e.Name) {
		return "", errors.New("invalid Firestore collection or database")
	}
	return path + "/" + esc(e.Name), nil
}

func (c firestoreBackend) Inspect(ctx context.Context, e model.Entity) (model.EntityInfo, error) {
	path, err := c.path(e)
	if err != nil {
		return model.EntityInfo{}, err
	}
	// A field mask checks access without returning document contents.
	if err = c.service.request(ctx, c.profile, http.MethodGet, path+"?pageSize=1&mask.fieldPaths=__name__", nil, &struct{}{}); err != nil {
		return model.EntityInfo{}, errors.New("could not inspect Firestore collection")
	}
	return model.EntityInfo{Entity: e, Properties: map[string]string{"Project": c.profile.String("projectId"), "Database": e.Namespace, "Collection": e.Name}}, nil
}

// Preserve Firestore's tagged values, including full-width integers and references.
func (c firestoreBackend) Read(ctx context.Context, r ReadRequest) (model.Page, error) {
	if r.Offset != 0 {
		return model.Page{}, errors.New("Firestore uses cursors")
	}
	path, err := c.path(r.Entity)
	if err != nil {
		return model.Page{}, err
	}
	for size := r.Limit; size > 0; size = max(1, size/2) {
		q := url.Values{"pageSize": {strconv.Itoa(size)}}
		if r.Cursor != "" {
			q.Set("pageToken", r.Cursor)
		}
		var out struct {
			Documents []struct {
				Name   string
				Fields map[string]any
			}
			NextPageToken string
		}
		err = c.service.request(ctx, c.profile, http.MethodGet, path+"?"+q.Encode(), nil, &out)
		if errors.Is(err, errCloudSize) && size > 1 {
			continue
		}
		if err != nil {
			return model.Page{}, errors.New("could not read Firestore documents. Check access and pagination")
		}
		b := documentPage(size)
		for _, doc := range out.Documents {
			id := doc.Name[strings.LastIndex(doc.Name, "/")+1:]
			if doc.Fields == nil {
				doc.Fields = map[string]any{}
			}
			if !b.addRow([]any{id, doc.Fields}) {
				break
			}
		}
		// A token advances an entire provider page. Retry smaller instead of dropping its tail.
		if b.Truncated && size > 1 {
			continue
		}
		b.NextOffset = 0
		b.NextCursor = out.NextPageToken
		b.HasMore = b.NextCursor != ""
		return b.Page, nil
	}
	return model.Page{}, errors.New("invalid Firestore limit")
}
