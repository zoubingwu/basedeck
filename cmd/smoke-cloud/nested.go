package main

import (
	"context"
	"encoding/csv"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/zoubingwu/basedeck/internal/connectors"
	"github.com/zoubingwu/basedeck/internal/model"
)

const nestedSchema = `{"fields":[
  {"name":"id","type":"INTEGER"},
  {"name":"profile","type":"RECORD","fields":[
    {"name":"city","type":"STRING"},
    {"name":"tags","type":"STRING","mode":"REPEATED"},
    {"name":"contacts","type":"RECORD","mode":"REPEATED","fields":[
      {"name":"label","type":"STRING"},
      {"name":"location","type":"STRUCT","fields":[
        {"name":"f","type":"STRING"},{"name":"v","type":"STRING"}
      ]}
    ]},
    {"name":"missing","type":"RECORD","fields":[{"name":"value","type":"STRING"}]}
  ]},
  {"name":"tags","type":"STRING","mode":"REPEATED"},
  {"name":"visits","type":"STRUCT","mode":"REPEATED","fields":[
    {"name":"city","type":"STRING"},{"name":"code","type":"NUMERIC"}
  ]},
  {"name":"json","type":"JSON"}
]}`

const nestedRows = `[
  {"f":[
    {"v":"9007199254740993"},
    {"v":{"f":[
      {"v":"Paris"},
      {"v":[{"v":""},{"v":"東京"}]},
      {"v":[{"v":{"f":[{"v":"home"},{"v":{"f":[{"v":"field f"},{"v":null}]}}]}}]},
      {"v":null}
    ]}},
    {"v":[{"v":""},{"v":"blue"}]},
    {"v":[{"v":{"f":[{"v":"Paris"},{"v":"12345678901234567890.123456789"}]}}]},
    {"v":"{\"v\":\"keep\",\"f\":[]}"}
  ]},
  {"f":[{"v":"2"},{"v":null},{"v":[]},{"v":[]},{"v":null}]}
]`

const decodedNestedRows = `[
  ["9007199254740993",{
    "city":"Paris","tags":["","東京"],
    "contacts":[{"label":"home","location":{"f":"field f","v":null}}],
    "missing":null
  },["","blue"],[{"city":"Paris","code":"12345678901234567890.123456789"}],"{\"v\":\"keep\",\"f\":[]}"],
  ["2",null,[],[],null]
]`

func checkNestedBigQuery(ctx context.Context, p model.Connection) {
	service := connectors.NewWithClient(&http.Client{Transport: fixtureTransport{nested: true}, Timeout: time.Second})
	defer service.Close()
	var expected [][]any
	must(json.Unmarshal([]byte(decodedNestedRows), &expected))
	want, err := json.Marshal(expected)
	must(err)
	for _, name := range []string{"inventory", "inventory_view", "inventory_external", "inventory_materialized"} {
		page, err := service.Read(ctx, p, connectors.ReadRequest{Entity: model.Entity{Namespace: "dataset", Name: name}, Limit: 2})
		must(err)
		got, err := json.Marshal(page.Rows)
		must(err)
		check(string(got) == string(want), "BigQuery "+name+" returned REST wrappers instead of named structured values")
		check(!page.HasMore && page.NextOffset == 2, "nested BigQuery pagination changed")
		wire, err := json.Marshal(page)
		must(err)
		var roundTrip model.Page
		must(json.Unmarshal(wire, &roundTrip))
		got, err = json.Marshal(roundTrip.Rows)
		must(err)
		check(string(got) == string(want), "structured preview JSON changed nested values")
		var exported strings.Builder
		must(page.WriteCSV(&exported))
		records, err := csv.NewReader(strings.NewReader(exported.String())).ReadAll()
		must(err)
		check(len(records) == 3 && records[1][0] == "9007199254740993", "nested CSV lost rows or bigint precision")
		for _, column := range []int{1, 2, 3} {
			var value any
			must(json.Unmarshal([]byte(records[1][column]), &value))
			got, err = json.Marshal(value)
			must(err)
			want, err := json.Marshal(expected[0][column])
			must(err)
			check(string(got) == string(want), "nested CSV changed named fields or array values")
		}
		check(records[1][4] == expected[0][4], "BigQuery JSON scalar was interpreted as API wrappers")
	}
	fmt.Println("PASS: BigQuery stored/external tables and views: nested values, scalar precision, JSON/CSV round-trip")
}
