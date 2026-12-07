package gen

import _ "embed"

// ToolCatalog is contracts/tools/catalog.json (API 1.44): the assistant's tools, copied by `make gen`.
//
//go:embed tools/catalog.json
var ToolCatalog []byte

// ToolActions is contracts/tools/actions.json: each screen's actions and own tools (alpha.12), copied by `make gen`.
//
//go:embed tools/actions.json
var ToolActions []byte

// ProviderPresets is contracts/providers/presets.json (API 1.51): the model provider presets, copied by `make gen`.
//
//go:embed providers/presets.json
var ProviderPresets []byte
