package connectors

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/athena"
	"github.com/aws/aws-sdk-go-v2/service/athena/types"
	"github.com/zoubingwu/basedeck/internal/model"
)

func athenaQuery(ctx context.Context, client *http.Client, p model.Connection, statement string, b *pageBuffer) error {
	creds := aws.Credentials{AccessKeyID: p.String("accessKeyId"), SecretAccessKey: p.String("secretAccessKey"), SessionToken: p.String("sessionToken")}
	if !creds.HasKeys() || p.String("region") == "" {
		return errors.New("Athena requires an AWS region, access key ID and secret access key")
	}
	// Use only this profile's credentials. Never fall back to the host's AWS identity.
	api := athena.New(athena.Options{
		Region: p.String("region"), HTTPClient: client,
		Credentials: aws.CredentialsProviderFunc(func(context.Context) (aws.Credentials, error) { return creds, nil }),
	})
	input := athena.StartQueryExecutionInput{QueryString: &statement}
	if group := p.String("workgroup"); group != "" {
		input.WorkGroup = &group
	}
	if location := p.String("outputLocation"); location != "" {
		input.ResultConfiguration = &types.ResultConfiguration{OutputLocation: &location}
	}
	if database := p.String("dbName"); database != "" {
		input.QueryExecutionContext = &types.QueryExecutionContext{Database: &database}
	}
	start, err := api.StartQueryExecution(ctx, &input)
	if err != nil {
		return err
	}
	if aws.ToString(start.QueryExecutionId) == "" {
		return errors.New("Athena did not return a query ID")
	}
	if err = waitAthena(ctx, api, start.QueryExecutionId); err != nil {
		return err
	}
	return athenaRows(ctx, api, start.QueryExecutionId, b)
}

func waitAthena(ctx context.Context, api *athena.Client, id *string) error {
	for {
		response, err := api.GetQueryExecution(ctx, &athena.GetQueryExecutionInput{QueryExecutionId: id})
		if err != nil && ctx.Err() == nil {
			return err
		}
		if err == nil {
			if response.QueryExecution == nil || response.QueryExecution.Status == nil {
				return errors.New("missing Athena query status")
			}
			status := response.QueryExecution.Status
			switch status.State {
			case types.QueryExecutionStateSucceeded:
				return nil
			case types.QueryExecutionStateFailed, types.QueryExecutionStateCancelled:
				return fmt.Errorf("Athena %s: %s", status.State, aws.ToString(status.StateChangeReason))
			}
		}
		select {
		case <-ctx.Done():
			stop, cancel := context.WithTimeout(context.WithoutCancel(ctx), 2*time.Second)
			defer cancel()
			_, _ = api.StopQueryExecution(stop, &athena.StopQueryExecutionInput{QueryExecutionId: id})
			return ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
}

func athenaRows(ctx context.Context, api *athena.Client, id *string, b *pageBuffer) error {
	input := athena.GetQueryResultsInput{QueryExecutionId: id, MaxResults: aws.Int32(int32(min(1000, b.limit+2)))}
	for {
		response, err := api.GetQueryResults(ctx, &input)
		if err != nil {
			return err
		}
		set := response.ResultSet
		if set == nil || set.ResultSetMetadata == nil {
			return errors.New("missing Athena result metadata")
		}
		rows := set.Rows
		if input.NextToken == nil {
			for _, c := range set.ResultSetMetadata.ColumnInfo {
				b.Columns = append(b.Columns, aws.ToString(c.Name))
			}
			// Athena puts column headings in the first row of the first page.
			if len(rows) > 0 {
				rows = rows[1:]
			}
		}
		for _, r := range rows {
			row := make([]any, len(b.Columns))
			for i, v := range r.Data {
				if i < len(row) && v.VarCharValue != nil {
					row[i] = *v.VarCharValue
				}
			}
			if !b.addRow(row) {
				return nil
			}
		}
		input.NextToken = response.NextToken
		if input.NextToken == nil {
			return nil
		}
	}
}
