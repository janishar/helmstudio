package studio

import (
	"bytes"
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
)

// Recheck checks a request's bearer token again: nil while it is still valid (not expired, signed out or disabled).
type Recheck func(ctx context.Context, token string) error

// controller serves /v1/studio. shutdown closes when the service stops, so an open event stream doesn't hold up the
// server's shutdown; recheck ends an open event stream once its token is no longer valid.
type controller struct {
	micro.Controller
	service  *Service
	recheck  Recheck
	shutdown <-chan struct{}
}

// NewController returns the controller. It takes no providers: the module's prefix guard authenticates all of /v1/.
func NewController(service *Service, recheck Recheck, shutdown <-chan struct{}) micro.Controller {
	return &controller{Controller: micro.NewController("/v1/studio", nil, nil), service: service, recheck: recheck,
		shutdown: shutdown}
}

// MountRoutes registers the routes of contracts/openapi.yaml's studio tag.
func (c *controller) MountRoutes(group *gin.RouterGroup) {
	group.GET("/sessions", c.listSessionsHandler)
	group.POST("/sessions", c.createSessionHandler)
	group.GET("/sessions/:id", c.getSessionHandler)
	group.PATCH("/sessions/:id", c.renameSessionHandler)
	group.DELETE("/sessions/:id", c.deleteSessionHandler)
	group.GET("/sessions/:id/runs", c.listRunsHandler)
	group.POST("/sessions/:id/runs", c.createRunHandler)
	group.GET("/sessions/:id/events", c.eventsHandler)
	group.GET("/workflows", c.listWorkflowsHandler)
	group.POST("/workflows", c.createWorkflowHandler)
	group.POST("/workflows/validate", c.validateWorkflowHandler)
	group.GET("/workflows/:id", c.getWorkflowHandler)
	group.PUT("/workflows/:id", c.replaceWorkflowHandler)
	group.PATCH("/workflows/:id", c.renameWorkflowHandler)
	group.DELETE("/workflows/:id", c.deleteWorkflowHandler)
	group.GET("/nodes", c.nodesHandler)
	group.POST("/runs/plan", c.planRunHandler)
	group.GET("/runs/:id", c.getRunHandler)
	group.POST("/runs/:id/cancel", c.cancelRunHandler)
	group.DELETE("/runs/:id", c.deleteRunHandler)
	group.GET("/hosts", c.listHostsHandler)
	group.GET("/storage", c.storageHandler)
	group.GET("/queue", c.queueHandler)
	group.GET("/batches", c.listBatchesHandler)
	group.POST("/batches", c.createBatchHandler)
	group.GET("/batches/:id", c.getBatchHandler)
	group.GET("/batches/:id/rows", c.listBatchRowsHandler)
	group.POST("/batches/:id/pause", c.controlBatchHandler(c.service.PauseBatch))
	group.POST("/batches/:id/resume", c.controlBatchHandler(c.service.ResumeBatch))
	group.POST("/batches/:id/stop", c.controlBatchHandler(c.service.StopBatch))
	group.POST("/batches/:id/rows/:row/retry", c.retryBatchRowHandler)
	group.GET("/batches/:id/events", c.batchEventsHandler)
	group.GET("/batches/:id/review", c.batchReviewHandler)
	group.POST("/batches/:id/rows/:row/pick", c.pickBatchRowHandler)
	group.GET("/batches/:id/rows/:row/execution", c.rowExecutionHandler)
	group.GET("/batches/:id/rows/:row/execution/:step/state", c.rowStepStateHandler)
	group.GET("/batches/:id/rows/:row/decisions", c.rowDecisionsHandler)
	group.POST("/batches/:id/again", c.againBatchHandler)
	group.GET("/takes/:id/decisions", c.takeDecisionsHandler)
	group.GET("/memory", c.listMemoryHandler)
	group.POST("/memory", c.createMemoryHandler)
	group.PATCH("/memory/:id", c.editMemoryHandler)
	group.DELETE("/memory/:id", c.deleteMemoryHandler)
	group.GET("/pipelines", c.listPipelinesHandler)
	group.POST("/pipelines", c.createPipelineHandler)
	group.POST("/pipelines/validate", c.validatePipelineHandler)
	group.GET("/pipelines/:id", c.getPipelineHandler)
	group.PUT("/pipelines/:id", c.replacePipelineHandler)
	group.PATCH("/pipelines/:id", c.renamePipelineHandler)
	group.DELETE("/pipelines/:id", c.deletePipelineHandler)
	group.POST("/pipelines/:id/judge-tests", c.createJudgeTestHandler)
	group.GET("/judge-tests/:id", c.getJudgeTestHandler)
	group.POST("/takes/:id/pipeline", c.saveTakeAsPipelineHandler)
	group.POST("/takes/:id/listen", c.listenHandler)
	group.GET("/takes/:id/speakers", c.getSpeakersHandler) // API 1.122: Revoice
	group.POST("/takes/:id/speakers", c.findSpeakersHandler)
	group.POST("/takes/:id/revoice", c.revoiceHandler)
	group.POST("/takes/:id/upscale", c.upscaleHandler)            // API 1.124: Upscale
	group.POST("/takes/:id/fill", c.fillHandler)                  // API 1.168: Slow-mo
	group.DELETE("/takes/:id/fills", c.deleteUnusedFillsHandler)  // API 1.168: Delete unused
	group.DELETE("/takes/:id/stretches", func(ctx *gin.Context) { // API 1.174: the Mixer's stretch versions, Delete unused
		if ctx.Query("unused") != "true" {
			sendError(ctx, network.NewUnprocessableError("unused=true only", nil))
			return
		}
		out, err := c.service.DeleteUnusedStretches(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
		reply(ctx, http.StatusOK, out, err)
	})
	group.POST("/takes/:id/stems", c.stemsHandler)   // API 1.150: Split stems
	group.GET("/takes/:id/score", c.getScoreHandler) // API 1.162: a YuE2 take's score
	group.POST("/takes/:id/score", c.scoreHandler)   // API 1.162: render an edited score
	group.GET("/batches/:id/chat", c.getChatHandler)
	group.POST("/batches/:id/chat", c.postChatHandler)
	group.GET("/model-sources", c.modelSourcesHandler)
	group.GET("/custom-nodes", c.customNodesHandler)
	group.GET("/admin/providers", c.listProvidersHandler)
	group.GET("/admin/session-names", c.getSessionNamesHandler)
	group.PUT("/admin/session-names", c.putSessionNamesHandler)
	group.GET("/admin/pipeline-model", c.getPipelineModelHandler)
	group.PUT("/admin/pipeline-model", c.putPipelineModelHandler)
	group.PUT("/admin/providers/:name", c.putProviderHandler)
	group.DELETE("/admin/providers/:name", c.deleteProviderHandler)
	group.POST("/admin/providers/:name/test", c.testProviderHandler)
	group.GET("/admin/provider-presets", c.listPresetsHandler)                   // API 1.51
	group.POST("/admin/provider-presets/:id/models", c.fetchPresetHandler)       // API 1.51
	group.GET("/admin/provider-keys/:key_secret", c.providerKeyHandler)          // API 1.51
	group.PUT("/admin/provider-keys/:key_secret", c.saveProviderKeyHandler)      // API 1.52
	group.DELETE("/admin/provider-keys/:key_secret", c.removeProviderKeyHandler) // API 1.52
	group.GET("/skills", c.listSkillsHandler)                                    // API 1.64
	group.GET("/skills/:skill", c.getSkillHandler)                               // API 1.64
	group.GET("/skills/:skill/files/:file", c.getSkillFileHandler)               // API 1.64
	group.GET("/model-guides/:family", c.getModelGuideHandler)                   // API 1.71
	group.GET("/model-guides/:family/files/:file", c.getModelGuideFileHandler)   // API 1.121
	group.GET("/plugins/:plugin", c.getPluginUseHandler)                         // API 1.70
	group.POST("/plugins/:plugin/tools/:tool", c.runPluginToolHandler)           // API 1.70
	group.GET("/admin/plugins", c.listPluginsHandler)                            // API 1.61
	group.POST("/admin/plugins/rescan", c.rescanPluginsHandler)                  // API 1.61
	group.PUT("/admin/plugins/:plugin", c.putPluginHandler)                      // API 1.61
	group.DELETE("/admin/plugins/:plugin", c.removePluginHandler)                // API 1.61
	group.POST("/admin/plugins/:plugin/provider", c.addPluginProviderHandler)    // API 1.61
	group.GET("/models", c.listModelsHandler)
	group.PUT("/models/:model/off", c.turnModelOffHandler)   // API 1.161
	group.DELETE("/models/:model/off", c.turnModelOnHandler) // API 1.161
	group.POST("/admin/models/:model/download", c.downloadModelHandler)
	group.DELETE("/admin/models/:model", c.deleteModelHandler)
	group.DELETE("/admin/loras/:lora_id", c.deleteSharedLoraHandler)
	group.GET("/admin/model-jobs", c.listModelJobsHandler)
	group.GET("/admin/model-jobs/:job_id", c.getModelJobHandler)
	group.POST("/admin/model-jobs/:job_id/cancel", c.cancelModelJobHandler)
	group.POST("/admin/hosts", c.addHostHandler)                   // API 1.173
	group.POST("/admin/hosts/:host/command", c.hostCommandHandler) // API 1.173
	group.PATCH("/admin/hosts/:host", c.labelHostHandler)          // API 1.173
	group.DELETE("/admin/hosts/:host", c.removeHostHandler)        // API 1.173
	group.POST("/admin/hosts/:host/unload", c.adminUnloadHandler)
	group.PUT("/admin/hosts/:host/settings", c.putHostSettingsHandler)
	group.PUT("/admin/hosts/:host/pins", c.putHostPinsHandler)
	group.PUT("/admin/hosts/:host/folders", c.putHostFoldersHandler)
	group.POST("/admin/storage/measure", c.measureStorageHandler)
	group.POST("/admin/storage/clear-caches", c.clearCachesHandler)
	group.GET("/library", c.listLibraryHandler)
	group.POST("/library", c.createLibraryItemHandler)
	group.GET("/library/:id", c.getLibraryItemHandler)
	group.PUT("/library/:id", c.replaceLibraryItemHandler)
	group.DELETE("/library/:id", c.deleteLibraryItemHandler)
	group.GET("/library/:id/:look_id", c.starterLookHandler) // :id is the starter look's family
	group.PUT("/library/:id/:look_id", c.starterLookHandler)
	group.DELETE("/library/:id/:look_id", c.starterLookHandler)
	c.mountTimelines(group)
	c.mountMagic(group) // API 1.80
	c.mountMixer(group) // API 1.148
	c.mountAssistant(group)
	c.mountCode(group) // API 1.137: code shots
}

// MountNats registers studio.runs.create (the service's group is "studio"), pipelines_service's request for a batch
// run, and studio.tools (API 1.15), an agent's tool call that needs studio's data.
func (c *controller) MountNats(group micro.NatsGroup) error {
	if err := group.AddGroup("runs").AddEndpoint("create", micro.NatsHandlerFunc(c.runsCreateHandler)); err != nil {
		return err
	}
	if err := group.AddEndpoint("see", micro.NatsHandlerFunc(c.seeHandler)); err != nil { // API 1.65
		return err
	}
	if err := group.AddGroup("plugins").AddEndpoint("pass", micro.NatsHandlerFunc(c.passHandler)); err != nil { // API 1.70
		return err
	}
	return group.AddEndpoint("tools", micro.NatsHandlerFunc(c.toolsHandler))
}

// seeHandler answers studio.see (API 1.65) with a take's pictures, or {error, code}.
func (c *controller) seeHandler(request micro.NatsRequest) {
	body := new(SeeRequest)
	if err := json.Unmarshal(request.Data(), body); err != nil {
		micro.RespondNatsMessage(request, &SeeReply{Error: "bad request: invalid JSON", Code: "invalid"})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second) // API 1.108: it may measure the take's facts on demand
	defer cancel()
	out := c.service.See(ctx, body)
	micro.RespondNatsMessage(request, &out)
}

// passHandler answers studio.plugins.pass (API 1.70) with a plugin call's pass, or {error, code}.
func (c *controller) passHandler(request micro.NatsRequest) {
	body := new(PassRequest)
	if err := json.Unmarshal(request.Data(), body); err != nil {
		micro.RespondNatsMessage(request, &PassReply{Error: "bad request: invalid JSON", Code: "invalid"})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out := c.service.PluginPass(ctx, body)
	micro.RespondNatsMessage(request, &out)
}

// toolsHandler answers studio.tools with {result, row?}, or {error, code}.
func (c *controller) toolsHandler(request micro.NatsRequest) {
	body := new(message.ToolsRequest)
	if err := json.Unmarshal(request.Data(), body); err != nil {
		micro.RespondNatsMessage(request, &message.ToolsReply{Error: "bad request: invalid JSON", Code: "invalid"})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second) // API 1.108: get_take and look_at may measure facts on demand
	defer cancel()
	out := c.service.Tool(ctx, body)
	micro.RespondNatsMessage(request, &out)
}

// runsCreateHandler answers studio.runs.create with the run, or {error, code}.
func (c *controller) runsCreateHandler(request micro.NatsRequest) {
	body := new(message.RunsCreate)
	if err := json.Unmarshal(request.Data(), body); err != nil {
		micro.RespondNatsMessage(request, &message.RunsCreateError{Error: "bad request: invalid JSON", Code: "invalid"})
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	out, refused := c.service.CreateBatchRun(ctx, body)
	if refused != nil {
		micro.RespondNatsMessage(request, refused)
		return
	}
	micro.RespondNatsMessage(request, &out)
}

// unprocessable is an error whose own {detail, …} body is its 422 (WorkflowError, TimelineError, TimelineEditError,
// MagicEditError).
type unprocessable interface {
	error
	unprocessable()
}

// sendError answers err: an unprocessable error as its 422 body, else as network sends it.
func sendError(ctx *gin.Context, err error) {
	if body, ok := errors.AsType[unprocessable](err); ok {
		network.SendJSON(ctx, http.StatusUnprocessableEntity, body)
		return
	}
	network.SendMixedError(ctx, err)
}

// reply sends out with status, or the error.
func reply[T any](ctx *gin.Context, status int, out T, err error) {
	if err != nil {
		sendError(ctx, err)
		return
	}
	network.SendJSON(ctx, status, out)
}

// withBody decodes and validates the JSON body, then answers fn(caller, :id, body) with status.
func withBody[B, T any](ctx *gin.Context, status int, fn func(caller common.Caller, id string, body *B) (T, error)) {
	body, err := network.ReqBody[B](ctx)
	if err != nil {
		network.SendMixedError(ctx, err)
		return
	}
	out, err := fn(common.MustCaller(ctx), ctx.Param("id"), body)
	reply(ctx, status, out, err)
}

// ------------------------------------------------------------------ sessions

// listSessionsHandler: GET /sessions.
func (c *controller) listSessionsHandler(ctx *gin.Context) {
	if page, ok := pageOr422(ctx, 100); ok {
		out, err := c.service.ListSessions(ctx.Request.Context(), common.MustCaller(ctx), page)
		reply(ctx, http.StatusOK, out, err)
	}
}

// pageOr422 is ParsePage of the request's query (def: the list's default limit); false after a 422 (API 1.92).
func pageOr422(ctx *gin.Context, def int) (Page, bool) {
	page, detail := ParsePage(ctx.Request.URL.Query(), def)
	if detail != "" {
		network.SendError(ctx, http.StatusUnprocessableEntity, detail)
	}
	return page, detail == ""
}

// createSessionHandler: POST /sessions — the body is optional.
func (c *controller) createSessionHandler(ctx *gin.Context) {
	body, err := network.ReqBodyOptional[dto.SessionCreate](ctx)
	if err == nil {
		if detail := body.Validate(); detail != "" {
			err = network.NewUnprocessableError(detail, nil)
		}
	}
	if err != nil {
		network.SendMixedError(ctx, err)
		return
	}
	out, err := c.service.CreateSession(ctx.Request.Context(), common.MustCaller(ctx), body)
	reply(ctx, http.StatusCreated, out, err)
}

// getSessionHandler: GET /sessions/{id}.
func (c *controller) getSessionHandler(ctx *gin.Context) {
	out, err := c.service.GetSession(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// renameSessionHandler: PATCH /sessions/{id}.
func (c *controller) renameSessionHandler(ctx *gin.Context) {
	withBody(ctx, http.StatusOK, func(caller common.Caller, id string, body *dto.SessionPatch) (dto.Session, error) {
		return c.service.RenameSession(ctx.Request.Context(), caller, id, body)
	})
}

// deleteSessionHandler: DELETE /sessions/{id}.
func (c *controller) deleteSessionHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeleteSession(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
}

// ------------------------------------------------------------------ workflows and hosts

// listWorkflowsHandler: GET /workflows?source=&media=.
func (c *controller) listWorkflowsHandler(ctx *gin.Context) {
	out, err := c.service.ListWorkflows(ctx.Request.Context(), common.MustCaller(ctx), ctx.Query("source"), ctx.Query("media"), ctx.Query("off"))
	reply(ctx, http.StatusOK, out, err)
}

// getWorkflowHandler: GET /workflows/{id}.
func (c *controller) getWorkflowHandler(ctx *gin.Context) {
	out, err := c.service.GetWorkflow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// createWorkflowHandler: POST /workflows — 201 with the workflow and its problems.
func (c *controller) createWorkflowHandler(ctx *gin.Context) {
	body, err := strictBody[dto.WorkflowCreate](ctx, false)
	var out dto.Workflow
	if err == nil {
		out, err = c.service.CreateWorkflow(ctx.Request.Context(), common.MustCaller(ctx), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// validateWorkflowHandler: POST /workflows/validate — other top-level keys are ignored (a WorkflowUpdate validates).
func (c *controller) validateWorkflowHandler(ctx *gin.Context) {
	body, err := strictBody[dto.WorkflowDoc](ctx, true)
	var out dto.WorkflowValidation
	if err == nil {
		out, err = c.service.ValidateWorkflow(ctx.Request.Context(), common.MustCaller(ctx), *body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// replaceWorkflowHandler: PUT /workflows/{id}.
func (c *controller) replaceWorkflowHandler(ctx *gin.Context) {
	body, err := strictBody[dto.WorkflowUpdate](ctx, false)
	var out dto.Workflow
	if err == nil {
		out, err = c.service.ReplaceWorkflow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// renameWorkflowHandler: PATCH /workflows/{id}.
func (c *controller) renameWorkflowHandler(ctx *gin.Context) {
	body, err := strictBody[dto.WorkflowPatch](ctx, false)
	var out dto.Workflow
	if err == nil {
		out, err = c.service.RenameWorkflow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// deleteWorkflowHandler: DELETE /workflows/{id}.
func (c *controller) deleteWorkflowHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeleteWorkflow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
}

// nodesHandler: GET /nodes?env=.
func (c *controller) nodesHandler(ctx *gin.Context) {
	env := ctx.Query("env")
	if env != "" && !envPattern.MatchString(env) {
		network.SendError(ctx, http.StatusUnprocessableEntity, "env must be 1-32 lower-case letters and digits")
		return
	}
	out, err := c.service.Nodes(env)
	reply(ctx, http.StatusOK, out, err)
}

// envPattern is an env name.
var envPattern = regexp.MustCompile(`^[a-z0-9]{1,32}$`)

// strictBody decodes a closed JSON body (an unknown field is 422; openTop ignores unknown top-level keys only) and
// validates it. The module's body limit caps it; a document is larger than helmgo's 64 KiB JSON cap allows.
func strictBody[B any](ctx *gin.Context, openTop bool) (*B, error) {
	if openTop {
		return strictBodyKeeping[B](ctx, "title", "family", "env", "nodes", "studio")
	}
	return strictBodyKeeping[B](ctx)
}

// strictBodyKeeping is strictBody; with keep given, top-level keys not in keep are ignored.
func strictBodyKeeping[B any](ctx *gin.Context, keep ...string) (*B, error) {
	openTop := len(keep) > 0
	invalid := func(err error) error { return network.NewUnprocessableError("invalid JSON body", err) }
	raw, err := io.ReadAll(ctx.Request.Body)
	if err != nil {
		return nil, invalid(err)
	}
	if openTop {
		var top map[string]json.RawMessage
		if err := json.Unmarshal(raw, &top); err != nil {
			return nil, invalid(err)
		}
		for key := range top {
			if !slices.Contains(keep, key) {
				delete(top, key)
			}
		}
		raw, _ = json.Marshal(top)
	}
	body := new(B)
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(body); err != nil {
		var detail string
		if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			detail = "unknown field " + strings.Trim(field, `"`)
		}
		return nil, network.NewUnprocessableError(cmp.Or(detail, "invalid JSON body"), err)
	}
	if validator, ok := any(body).(network.Validator); ok {
		if detail := validator.Validate(); detail != "" {
			return nil, network.NewUnprocessableError(detail, nil)
		}
	}
	return body, nil
}

// queueHandler: GET /queue — the caller's open runs and, per host, a count of others' queued runs.
func (c *controller) queueHandler(ctx *gin.Context) {
	out, err := c.service.Queue(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// listHostsHandler: GET /hosts.
func (c *controller) listHostsHandler(ctx *gin.Context) {
	out, err := c.service.Hosts(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// ------------------------------------------------------------------ runs

// listRunsHandler: GET /sessions/{id}/runs.
func (c *controller) listRunsHandler(ctx *gin.Context) {
	if page, ok := pageOr422(ctx, 100); ok {
		out, err := c.service.ListRuns(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), page)
		reply(ctx, http.StatusOK, out, err)
	}
}

// createRunHandler: POST /sessions/{id}/runs — 202 with the run, queued or already failed.
func (c *controller) createRunHandler(ctx *gin.Context) {
	withBody(ctx, http.StatusAccepted, func(caller common.Caller, id string, body *dto.RunRequest) (dto.Run, error) {
		return c.service.CreateRun(ctx.Request.Context(), caller, id, body)
	})
}

// planRunHandler: POST /runs/plan — the run's planned peak, nothing stored (API 1.25).
func (c *controller) planRunHandler(ctx *gin.Context) {
	withBody(ctx, http.StatusOK, func(caller common.Caller, _ string, body *dto.RunRequest) (dto.RunPlan, error) {
		return c.service.PlanRun(ctx.Request.Context(), caller, body)
	})
}

// getRunHandler: GET /runs/{id}.
func (c *controller) getRunHandler(ctx *gin.Context) {
	out, err := c.service.GetRun(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// deleteRunHandler: DELETE /runs/{id} — 204 (API 1.43).
func (c *controller) deleteRunHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeleteRun(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
}

// cancelRunHandler: POST /runs/{id}/cancel — 202 with the run as it is now.
func (c *controller) cancelRunHandler(ctx *gin.Context) {
	out, err := c.service.CancelRun(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusAccepted, out, err)
}

// ------------------------------------------------------------------ events

// eventsHandler: GET /sessions/{id}/events — JSON page after ?since, or SSE with Accept: text/event-stream (replay
// after since / Last-Event-ID, then new events as they are stored).
func (c *controller) eventsHandler(ctx *gin.Context) {
	c.serveEvents(ctx, func(requestCtx context.Context, since int64) (any, []sseEvent, int64, error) {
		page, err := c.service.Events(requestCtx, common.MustCaller(ctx), ctx.Param("id"), since)
		events := make([]sseEvent, len(page.Events))
		for i, event := range page.Events {
			events[i] = sseEvent{event.Seq, event.Type, event}
		}
		return page, events, page.LastSeq, err
	})
}

// sseEvent is one event as a stream sends it: id, event and data (the whole event as JSON).
type sseEvent struct {
	Seq  int64
	Type string
	Data any
}

// serveEvents answers an event log: the JSON page after ?since, or SSE with Accept: text/event-stream (replay after
// since / Last-Event-ID, then new events as they are stored). The stream checks its token again before every poll and
// ends once it is expired or revoked; the client reconnects with a fresh token and Last-Event-ID. read returns the
// page, its events and the next cursor.
func (c *controller) serveEvents(ctx *gin.Context, read func(ctx context.Context, since int64) (any, []sseEvent, int64, error)) {
	cursor := ctx.Query("since")
	if last := ctx.GetHeader("Last-Event-ID"); last != "" {
		cursor = last
	}
	since := int64(0)
	if cursor != "" {
		var err error
		if since, err = strconv.ParseInt(cursor, 10, 64); err != nil || since < 0 {
			network.SendError(ctx, http.StatusUnprocessableEntity, "since must be a whole number >= 0")
			return
		}
	}
	requestCtx, token := ctx.Request.Context(), network.BearerToken(ctx)
	page, events, last, err := read(requestCtx, since) // 404 before any stream starts
	if err != nil || !strings.Contains(ctx.GetHeader("Accept"), "text/event-stream") {
		reply(ctx, http.StatusOK, page, err)
		return
	}
	writer := ctx.Writer
	header := writer.Header()
	header.Set("Content-Type", "text/event-stream")
	header.Set("Cache-Control", "no-cache")
	header.Set("X-Accel-Buffering", "no")
	writer.WriteHeader(http.StatusOK)
	flusher := http.NewResponseController(writer)
	send := func(events []sseEvent) bool {
		for _, event := range events {
			data, _ := json.Marshal(event.Data)
			if _, err := fmt.Fprintf(writer, "id: %d\nevent: %s\ndata: %s\n\n", event.Seq, event.Type, data); err != nil {
				return false
			}
		}
		return flusher.Flush() == nil
	}
	if !send(events) {
		return
	}
	since = last
	poll, ping := time.NewTicker(PollEvery), time.NewTicker(KeepAlive)
	defer poll.Stop()
	defer ping.Stop()
	for {
		select {
		case <-requestCtx.Done():
			return
		case <-c.shutdown:
			return
		case <-ping.C:
			if _, err := fmt.Fprint(writer, ": keep-alive\n\n"); err != nil || flusher.Flush() != nil {
				return
			}
		case <-poll.C:
			if c.recheck(requestCtx, token) != nil {
				return
			}
			_, events, last, err := read(requestCtx, since)
			if err != nil { // gone, or the database is down: the client reconnects with Last-Event-ID
				return
			}
			if len(events) > 0 && !send(events) {
				return
			}
			since = last
		}
	}
}

// ------------------------------------------------------------------ batches

// listBatchesHandler: GET /batches.
func (c *controller) listBatchesHandler(ctx *gin.Context) {
	page, ok := pageOr422(ctx, 60)
	if !ok {
		return
	}
	states := ctx.QueryArray("state") // API 1.92
	for _, state := range states {
		if !slices.Contains(batchStates, state) {
			network.SendError(ctx, http.StatusUnprocessableEntity, "state must be one of "+strings.Join(batchStates, ", "))
			return
		}
	}
	out, err := c.service.ListBatches(ctx.Request.Context(), common.MustCaller(ctx), page, states)
	reply(ctx, http.StatusOK, out, err)
}

// batchStates are BatchStatus's values (contracts/openapi.yaml), GET /batches's state filter.
var batchStates = []string{"queued", "running", "waiting", "paused", "done", "failed", "stopped"}

// createBatchHandler: POST /batches — 202 with the batch, queued.
func (c *controller) createBatchHandler(ctx *gin.Context) {
	withBody(ctx, http.StatusAccepted, func(caller common.Caller, _ string, body *dto.BatchCreate) (dto.Batch, error) {
		return c.service.CreateBatch(ctx.Request.Context(), caller, body)
	})
}

// getBatchHandler: GET /batches/{id}.
func (c *controller) getBatchHandler(ctx *gin.Context) {
	out, err := c.service.GetBatch(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// listBatchRowsHandler: GET /batches/{id}/rows — 404 before any 422.
func (c *controller) listBatchRowsHandler(ctx *gin.Context) {
	page, detail := ParsePage(ctx.Request.URL.Query(), 60)
	caller := common.MustCaller(ctx)
	if detail != "" {
		if _, err := c.service.GetBatch(ctx.Request.Context(), caller, ctx.Param("id")); err != nil {
			network.SendMixedError(ctx, err)
			return
		}
		network.SendError(ctx, http.StatusUnprocessableEntity, detail)
		return
	}
	out, err := c.service.ListBatchRows(ctx.Request.Context(), caller, ctx.Param("id"), page)
	reply(ctx, http.StatusOK, out, err)
}

// controlBatchHandler: POST /batches/{id}/pause, /resume, /stop — 202 with the batch as it is now.
func (c *controller) controlBatchHandler(fn func(context.Context, common.Caller, string) (dto.Batch, error)) gin.HandlerFunc {
	return func(ctx *gin.Context) {
		out, err := fn(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
		reply(ctx, http.StatusAccepted, out, err)
	}
}

// retryBatchRowHandler: POST /batches/{id}/rows/{row}/retry — 202 with the row, queued again; the optional body
// {from_step} retries a pipeline row from a step.
func (c *controller) retryBatchRowHandler(ctx *gin.Context) {
	body, err := optionalBody[dto.BatchRowRetry](ctx)
	var out dto.BatchRow
	if err == nil {
		out, err = c.service.RetryBatchRow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("row"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// optionalBody decodes a closed JSON body that may be absent (nil) and validates it.
func optionalBody[B any](ctx *gin.Context) (*B, error) {
	if ctx.Request.ContentLength == 0 {
		return nil, nil
	}
	return strictBody[B](ctx, false)
}

// batchReviewHandler: GET /batches/{id}/review.
func (c *controller) batchReviewHandler(ctx *gin.Context) {
	out, err := c.service.BatchReview(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// pickBatchRowHandler: POST /batches/{id}/rows/{row}/pick — 202 with the row, moving on.
func (c *controller) pickBatchRowHandler(ctx *gin.Context) {
	body, err := strictBody[dto.BatchPick](ctx, false)
	var out dto.BatchRow
	if err == nil {
		out, err = c.service.PickBatchRow(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("row"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// rowExecutionHandler: GET /batches/{id}/rows/{row}/execution[?attempt=].
func (c *controller) rowExecutionHandler(ctx *gin.Context) {
	out, err := c.service.RowExecution(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("row"),
		ctx.Query("attempt"))
	reply(ctx, http.StatusOK, out, err)
}

// rowStepStateHandler: GET /batches/{id}/rows/{row}/execution/{step}/state[?attempt=].
func (c *controller) rowStepStateHandler(ctx *gin.Context) {
	out, err := c.service.RowStepState(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("row"),
		ctx.Param("step"), ctx.Query("attempt"))
	reply(ctx, http.StatusOK, out, err)
}

// rowDecisionsHandler: GET /batches/{id}/rows/{row}/decisions[?attempt=].
func (c *controller) rowDecisionsHandler(ctx *gin.Context) {
	out, err := c.service.RowDecisions(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("row"),
		ctx.Query("attempt"))
	reply(ctx, http.StatusOK, out, err)
}

// takeDecisionsHandler: GET /takes/{id}/decisions.
func (c *controller) takeDecisionsHandler(ctx *gin.Context) {
	out, err := c.service.TakeDecisions(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// againBatchHandler: POST /batches/{id}/again — 201 with the new batch.
func (c *controller) againBatchHandler(ctx *gin.Context) {
	body, err := strictBody[dto.BatchAgain](ctx, false)
	var out dto.Batch
	if err == nil {
		out, err = c.service.AgainBatch(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// listMemoryHandler: GET /memory?pipeline_id=&kind= — an unknown pipeline is a 404.
func (c *controller) listMemoryHandler(ctx *gin.Context) {
	out, err := c.service.ListMemory(ctx.Request.Context(), common.MustCaller(ctx), ctx.Query("pipeline_id"), ctx.Query("kind"))
	reply(ctx, http.StatusOK, out, err)
}

// createMemoryHandler: POST /memory — 201 with the note.
func (c *controller) createMemoryHandler(ctx *gin.Context) {
	body, err := strictBody[dto.MemoryCreate](ctx, false)
	var out dto.MemoryItem
	if err == nil {
		out, err = c.service.CreateMemoryNote(ctx.Request.Context(), common.MustCaller(ctx), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// editMemoryHandler: PATCH /memory/{item_id} — 200 with the item (plan 62 P8).
func (c *controller) editMemoryHandler(ctx *gin.Context) {
	body, err := strictBody[dto.MemoryPatch](ctx, false)
	var out dto.MemoryItem
	if err == nil {
		out, err = c.service.EditMemoryItem(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// deleteMemoryHandler: DELETE /memory/{item_id} — 204.
func (c *controller) deleteMemoryHandler(ctx *gin.Context) {
	if err := c.service.DeleteMemoryItem(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")); err != nil {
		network.SendMixedError(ctx, err)
		return
	}
	ctx.Status(http.StatusNoContent)
}

// createJudgeTestHandler: POST /pipelines/{id}/judge-tests — 202 with the test (API 1.28).
func (c *controller) createJudgeTestHandler(ctx *gin.Context) {
	body, err := strictBody[dto.JudgeTestCreate](ctx, false)
	var out dto.JudgeTest
	if err == nil {
		out, err = c.service.CreateJudgeTest(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// getJudgeTestHandler: GET /judge-tests/{id}.
func (c *controller) getJudgeTestHandler(ctx *gin.Context) {
	out, err := c.service.GetJudgeTest(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// ------------------------------------------------------------------ pipelines

// listPipelinesHandler: GET /pipelines.
func (c *controller) listPipelinesHandler(ctx *gin.Context) {
	if page, ok := pageOr422(ctx, MaxPipelines); ok {
		out, err := c.service.ListPipelines(ctx.Request.Context(), common.MustCaller(ctx), page)
		reply(ctx, http.StatusOK, out, err)
	}
}

// getPipelineHandler: GET /pipelines/{id}.
func (c *controller) getPipelineHandler(ctx *gin.Context) {
	out, err := c.service.GetPipeline(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// createPipelineHandler: POST /pipelines — 201 with the pipeline and its problems.
func (c *controller) createPipelineHandler(ctx *gin.Context) {
	body, err := strictBody[dto.PipelineCreate](ctx, false)
	var out dto.Pipeline
	if err == nil {
		out, err = c.service.CreatePipeline(ctx.Request.Context(), common.MustCaller(ctx), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// validatePipelineHandler: POST /pipelines/validate — other top-level keys are ignored.
func (c *controller) validatePipelineHandler(ctx *gin.Context) {
	body, err := strictBodyKeeping[dto.PipelineDoc](ctx, "title", "nodes", "edges", "remote")
	var out dto.PipelineValidation
	if err == nil {
		out, err = c.service.ValidatePipeline(ctx.Request.Context(), common.MustCaller(ctx), *body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// replacePipelineHandler: PUT /pipelines/{id}.
func (c *controller) replacePipelineHandler(ctx *gin.Context) {
	body, err := strictBody[dto.PipelineUpdate](ctx, false)
	var out dto.Pipeline
	if err == nil {
		out, err = c.service.ReplacePipeline(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// renamePipelineHandler: PATCH /pipelines/{id}.
func (c *controller) renamePipelineHandler(ctx *gin.Context) {
	body, err := strictBody[dto.PipelinePatch](ctx, false)
	var out dto.Pipeline
	if err == nil {
		out, err = c.service.RenamePipeline(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// deletePipelineHandler: DELETE /pipelines/{id}.
func (c *controller) deletePipelineHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeletePipeline(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
}

// listenHandler: POST /takes/{id}/listen — 202 with the listen run (API 1.107).
func (c *controller) listenHandler(ctx *gin.Context) {
	body, err := strictBody[dto.ListenRequest](ctx, false)
	var out dto.ListenRun
	if err == nil { // strict: an unknown key is a 422; Validate ran
		out, err = c.service.Listen(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// getSpeakersHandler: GET /takes/{id}/speakers — the take's scan (API 1.122).
func (c *controller) getSpeakersHandler(ctx *gin.Context) {
	out, err := c.service.GetSpeakers(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Query("separator"),
		ctx.Query("board_id"), ctx.Query("block"))
	reply(ctx, http.StatusOK, out, err)
}

// findSpeakersHandler: POST /takes/{id}/speakers — 202 with the scan (API 1.122); the body is optional.
func (c *controller) findSpeakersHandler(ctx *gin.Context) {
	body, err := optionalBody[dto.SpeakerScanRequest](ctx)
	var out dto.SpeakerScan
	if err == nil {
		if body == nil {
			body = &dto.SpeakerScanRequest{}
		}
		if detail := body.Validate(); detail != "" {
			err = network.NewUnprocessableError(detail, nil)
		} else {
			out, err = c.service.FindSpeakers(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body,
				ctx.Query("board_id"), ctx.Query("block"))
		}
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// revoiceHandler: POST /takes/{id}/revoice — 202 with the revoice run (API 1.122).
func (c *controller) revoiceHandler(ctx *gin.Context) {
	body, err := strictBody[dto.RevoiceRequest](ctx, false)
	var out dto.Run
	if err == nil {
		out, err = c.service.Revoice(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// stemsHandler: POST /takes/{id}/stems — 202 with the split run (API 1.150).
func (c *controller) stemsHandler(ctx *gin.Context) {
	body, err := strictBody[dto.StemSplit](ctx, false)
	var run dto.Run
	if err == nil {
		run, err = c.service.SplitStems(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, run, err)
}

// getScoreHandler: GET /takes/{id}/score — a YuE2 take's ABC, sections and tempo (API 1.162).
func (c *controller) getScoreHandler(ctx *gin.Context) {
	out, err := c.service.GetScore(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// scoreHandler: POST /takes/{id}/score — 202 with the yue2-score run (API 1.162).
func (c *controller) scoreHandler(ctx *gin.Context) {
	body, err := strictBody[dto.ScoreRender](ctx, false)
	var run dto.Run
	if err == nil {
		run, err = c.service.RenderScore(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, run, err)
}

// upscaleHandler: POST /takes/{id}/upscale — 202 with the upscale run, or 200 with its plan (plan: true; API 1.124).
func (c *controller) upscaleHandler(ctx *gin.Context) {
	body, err := strictBody[dto.UpscaleRequest](ctx, false)
	if err != nil {
		sendError(ctx, err)
		return
	}
	plan, run, err := c.service.Upscale(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	if plan != nil {
		reply(ctx, http.StatusOK, plan, err)
		return
	}
	reply(ctx, http.StatusAccepted, run, err)
}

// fillHandler: POST /takes/{id}/fill — 202 with the fill run, or 200 with the plan (plan: true; API 1.168).
func (c *controller) fillHandler(ctx *gin.Context) {
	body, err := strictBody[dto.FillRequest](ctx, false)
	if err != nil {
		sendError(ctx, err)
		return
	}
	plan, run, err := c.service.Fill(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	if plan != nil {
		reply(ctx, http.StatusOK, plan, err)
		return
	}
	reply(ctx, http.StatusAccepted, run, err)
}

// deleteUnusedFillsHandler: DELETE /takes/{id}/fills?unused=true — 200 with what went (API 1.168).
func (c *controller) deleteUnusedFillsHandler(ctx *gin.Context) {
	if ctx.Query("unused") != "true" {
		sendError(ctx, network.NewUnprocessableError("unused=true only", nil))
		return
	}
	out, err := c.service.DeleteUnusedFills(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// saveTakeAsPipelineHandler: POST /takes/{id}/pipeline — 201 with the new pipeline; the body is optional.
func (c *controller) saveTakeAsPipelineHandler(ctx *gin.Context) {
	body, err := optionalBody[dto.TakePipeline](ctx)
	var out dto.Pipeline
	if err == nil {
		if body == nil {
			body = &dto.TakePipeline{}
		}
		out, err = c.service.SaveTakeAsPipeline(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// batchEventsHandler: GET /batches/{id}/events — like the session events, per-batch seq.
func (c *controller) batchEventsHandler(ctx *gin.Context) {
	c.serveEvents(ctx, func(requestCtx context.Context, since int64) (any, []sseEvent, int64, error) {
		page, err := c.service.BatchEvents(requestCtx, common.MustCaller(ctx), ctx.Param("id"), since)
		events := make([]sseEvent, len(page.Events))
		for i, event := range page.Events {
			events[i] = sseEvent{event.Seq, event.Type, event}
		}
		return page, events, page.LastSeq, err
	})
}

// ------------------------------------------------------------------ the library

// listLibraryHandler: GET /library?kind=&group=&q=&source=&family=&workflow=&limit=.
func (c *controller) listLibraryHandler(ctx *gin.Context) {
	query, detail := ParseLibraryQuery(ctx.Query("kind"), ctx.Query("group"), ctx.Query("q"), ctx.Query("limit"))
	query.Source, query.Family, query.Workflow = ctx.Query("source"), ctx.Query("family"), ctx.Query("workflow")
	words := ctx.Query("words") // API 1.92
	for _, word := range strings.Fields(strings.ToLower(words)) {
		query.Words = append(query.Words, cmp.Or(strings.TrimPrefix(word, "@"), word))
	}
	switch {
	case detail != "":
	case utf8.RuneCountInString(words) > 200:
		detail = "words must be at most 200 characters"
	case query.Source != "" && query.Source != "mine" && query.Source != "starter":
		detail = "source must be mine or starter"
	case query.Family != "" && !familySlug.MatchString(query.Family):
		detail = "family must be a family id"
	case query.Workflow != "" && !familySlug.MatchString(query.Workflow):
		detail = "unknown workflow " + query.Workflow
	}
	if detail != "" {
		network.SendError(ctx, http.StatusUnprocessableEntity, detail)
		return
	}
	out, err := c.service.ListLibrary(ctx.Request.Context(), common.MustCaller(ctx), query)
	reply(ctx, http.StatusOK, out, err)
}

// familySlug is a family id (and the shape of a workflow id: a template slug or a UUID).
var familySlug = regexp.MustCompile(`^[a-z0-9][a-z0-9_-]{0,63}$`)

// MaxLibraryList is the most items GET /library answers (own items and the starter looks).
const MaxLibraryList = 1000

// ParseLibraryQuery checks GET /library's query: q trimmed, a leading @ dropped, lower-cased; limit 1-1000 (1000).
func ParseLibraryQuery(kind, group, q, limit string) (LibraryQuery, string) {
	out := LibraryQuery{Kind: kind, Group: group, Q: strings.ToLower(strings.TrimPrefix(strings.TrimSpace(q), "@")), Limit: MaxLibraryList}
	switch {
	case kind != "" && kind != "element" && kind != "look" && kind != "voice":
		return out, "kind must be element, look or voice"
	case group != "" && !slices.Contains(dto.AllGroups(), group):
		return out, "group must be one of " + strings.Join(dto.AllGroups(), ", ")
	case utf8.RuneCountInString(q) > 80:
		return out, "q must be at most 80 characters"
	}
	if limit != "" {
		n, err := strconv.Atoi(limit)
		if err != nil || n < 1 || n > MaxLibraryList {
			return out, "limit must be a whole number from 1 to 1000"
		}
		out.Limit = n
	}
	return out, ""
}

// createLibraryItemHandler: POST /library — 201 with the item.
func (c *controller) createLibraryItemHandler(ctx *gin.Context) {
	body, err := strictBody[dto.LibraryItemCreate](ctx, false)
	var out dto.LibraryItem
	if err == nil {
		out, err = c.service.CreateLibraryItem(ctx.Request.Context(), common.MustCaller(ctx), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// starterLookHandler: GET, PUT and DELETE /library/{family}/{look_id} — a starter look or voice (writes are 409).
func (c *controller) starterLookHandler(ctx *gin.Context) {
	id := ctx.Param("id") + "/" + ctx.Param("look_id")
	if !dto.LookID.MatchString(id) {
		network.SendMixedError(ctx, errNotFound)
		return
	}
	if ctx.Request.Method == http.MethodGet {
		out, err := c.service.GetStarterLook(ctx.Request.Context(), id)
		reply(ctx, http.StatusOK, out, err)
		return
	}
	network.SendMixedError(ctx, c.service.WriteStarterLook(ctx.Request.Context(), id))
}

// getLibraryItemHandler: GET /library/{id}.
func (c *controller) getLibraryItemHandler(ctx *gin.Context) {
	out, err := c.service.GetLibraryItem(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// replaceLibraryItemHandler: PUT /library/{id}.
func (c *controller) replaceLibraryItemHandler(ctx *gin.Context) {
	body, err := strictBody[dto.LibraryItemUpdate](ctx, false)
	var out dto.LibraryItem
	if err == nil {
		out, err = c.service.ReplaceLibraryItem(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// deleteLibraryItemHandler: DELETE /library/{id} — 204.
func (c *controller) deleteLibraryItemHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeleteLibraryItem(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
}

// ------------------------------------------------------------------ API 1.15: the director's chat, model sources

// getChatHandler: GET /batches/{id}/chat.
func (c *controller) getChatHandler(ctx *gin.Context) {
	out, err := c.service.Chat(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
	reply(ctx, http.StatusOK, out, err)
}

// postChatHandler: POST /batches/{id}/chat — 202 with the message, stored.
func (c *controller) postChatHandler(ctx *gin.Context) {
	body, err := strictBody[dto.ChatPost](ctx, false)
	var out dto.ChatMessage
	if err == nil {
		out, err = c.service.PostChat(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// modelSourcesHandler: GET /model-sources.
func (c *controller) modelSourcesHandler(ctx *gin.Context) {
	out, err := c.service.ModelSources(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// customNodesHandler: GET /custom-nodes.
func (c *controller) customNodesHandler(ctx *gin.Context) {
	out, err := c.service.CustomNodes()
	reply(ctx, http.StatusOK, out, err)
}

// getSessionNamesHandler: GET /admin/session-names (API 1.43).
func (c *controller) getSessionNamesHandler(ctx *gin.Context) {
	out, err := c.service.GetSessionNames(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// putSessionNamesHandler: PUT /admin/session-names — 403 before the body is read.
func (c *controller) putSessionNamesHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	if !caller.IsAdmin() {
		network.SendMixedError(ctx, errAdmin)
		return
	}
	body, err := strictBody[dto.SessionNamesPut](ctx, false)
	if err == nil {
		if detail := body.Validate(); detail != "" {
			err = network.NewUnprocessableError(detail, nil)
		}
	}
	var out dto.SessionNames
	if err == nil {
		out, err = c.service.PutSessionNames(ctx.Request.Context(), caller, body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// getPipelineModelHandler: GET /admin/pipeline-model (API 1.74).
func (c *controller) getPipelineModelHandler(ctx *gin.Context) {
	out, err := c.service.GetPipelineModel(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// putPipelineModelHandler: PUT /admin/pipeline-model — 403 before the body is read.
func (c *controller) putPipelineModelHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	if !caller.IsAdmin() {
		network.SendMixedError(ctx, errAdmin)
		return
	}
	body, err := strictBody[dto.PipelineModelPut](ctx, false)
	if err == nil {
		if detail := body.Validate(); detail != "" {
			err = network.NewUnprocessableError(detail, nil)
		}
	}
	var out dto.PipelineModel
	if err == nil {
		out, err = c.service.PutPipelineModel(ctx.Request.Context(), caller, body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// listProvidersHandler: GET /admin/providers.
func (c *controller) listProvidersHandler(ctx *gin.Context) {
	out, err := c.service.ListProviders(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// putProviderHandler: PUT /admin/providers/{name} — 201 created, 200 replaced; 403 before the body is read.
func (c *controller) putProviderHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	if !caller.IsAdmin() {
		network.SendMixedError(ctx, errAdmin)
		return
	}
	body, err := strictBody[dto.ProviderPut](ctx, false)
	var out dto.Provider
	created := false
	if err == nil {
		out, created, err = c.service.PutProvider(ctx.Request.Context(), caller, ctx.Param("name"), body)
	}
	reply(ctx, map[bool]int{true: http.StatusCreated, false: http.StatusOK}[created], out, err)
}

// deleteProviderHandler: DELETE /admin/providers/{name} — 204.
func (c *controller) deleteProviderHandler(ctx *gin.Context) {
	noContent(ctx, c.service.DeleteProvider(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("name")))
}

// testProviderHandler: POST /admin/providers/{name}/test[?model=].
func (c *controller) testProviderHandler(ctx *gin.Context) {
	out, err := c.service.TestProvider(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("name"), ctx.Query("model"))
	reply(ctx, http.StatusOK, out, err)
}

// listPresetsHandler: GET /admin/provider-presets (API 1.51).
func (c *controller) listPresetsHandler(ctx *gin.Context) {
	out, err := c.service.ProviderPresets(common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// fetchPresetHandler: POST /admin/provider-presets/{id}/models — the body is optional (ProviderFetch); 403 before it
// is read; a base_url in it is an unknown field (422).
func (c *controller) fetchPresetHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	body, err := &dto.ProviderFetch{}, error(nil)
	if !caller.IsAdmin() {
		err = errAdmin
	} else if ctx.Request.ContentLength != 0 {
		body, err = strictBody[dto.ProviderFetch](ctx, false)
	}
	var out dto.ProviderTest
	if err == nil {
		out, err = c.service.FetchPresetModels(ctx.Request.Context(), caller, ctx.Param("id"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// providerKeyHandler: GET /admin/provider-keys/{key_secret} (API 1.51).
func (c *controller) providerKeyHandler(ctx *gin.Context) {
	out, err := c.service.ProviderKey(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("key_secret"))
	reply(ctx, http.StatusOK, out, err)
}

// saveProviderKeyHandler: PUT /admin/provider-keys/{key_secret} (API 1.52) — 403 before the body is read.
func (c *controller) saveProviderKeyHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.ProviderKeySave](ctx)
	var out dto.ProviderKeySaved
	if err == nil {
		out, err = c.service.SaveProviderKey(ctx.Request.Context(), caller, ctx.Param("key_secret"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// removeProviderKeyHandler: DELETE /admin/provider-keys/{key_secret} (API 1.52).
func (c *controller) removeProviderKeyHandler(ctx *gin.Context) {
	out, err := c.service.RemoveProviderKey(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("key_secret"))
	reply(ctx, http.StatusOK, out, err)
}

// listSkillsHandler: GET /skills (API 1.64).
func (c *controller) listSkillsHandler(ctx *gin.Context) {
	out, err := c.service.ListSkills(ctx.Request.Context())
	reply(ctx, http.StatusOK, out, err)
}

// getSkillHandler: GET /skills/{skill} (API 1.64).
func (c *controller) getSkillHandler(ctx *gin.Context) {
	out, err := c.service.GetSkill(ctx.Request.Context(), ctx.Param("skill"))
	reply(ctx, http.StatusOK, out, err)
}

// getSkillFileHandler: GET /skills/{skill}/files/{file} (API 1.64).
func (c *controller) getSkillFileHandler(ctx *gin.Context) {
	out, err := c.service.GetSkillFile(ctx.Request.Context(), ctx.Param("skill"), ctx.Param("file"))
	reply(ctx, http.StatusOK, out, err)
}

// getModelGuideHandler: GET /model-guides/{family} (API 1.71).
func (c *controller) getModelGuideHandler(ctx *gin.Context) {
	err := c.service.GuideOff(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("family")) // API 1.161
	var out dto.ModelGuide
	if err == nil {
		out, err = c.service.GetModelGuide(ctx.Param("family"))
	}
	reply(ctx, http.StatusOK, out, err)
}

// getModelGuideFileHandler: GET /model-guides/{family}/files/{file} (API 1.121).
func (c *controller) getModelGuideFileHandler(ctx *gin.Context) {
	err := c.service.GuideOff(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("family")) // API 1.161
	var out dto.ModelGuideFile
	if err == nil {
		out, err = c.service.GetModelGuideFile(ctx.Param("family"), ctx.Param("file"))
	}
	reply(ctx, http.StatusOK, out, err)
}

// getPluginUseHandler: GET /plugins/{plugin} (API 1.70).
func (c *controller) getPluginUseHandler(ctx *gin.Context) {
	out, err := c.service.GetPluginUse(ctx.Request.Context(), ctx.Param("plugin"))
	reply(ctx, http.StatusOK, out, err)
}

// runPluginToolHandler: POST /plugins/{plugin}/tools/{tool} (API 1.70).
func (c *controller) runPluginToolHandler(ctx *gin.Context) {
	body, err := strictBody[dto.PluginToolRun](ctx, false)
	var out dto.PluginToolDone
	if err == nil {
		out, err = c.service.RunPluginTool(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("plugin"), ctx.Param("tool"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// listPluginsHandler: GET /admin/plugins (API 1.61).
func (c *controller) listPluginsHandler(ctx *gin.Context) {
	out, err := c.service.ListPlugins(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// rescanPluginsHandler: POST /admin/plugins/rescan (API 1.61).
func (c *controller) rescanPluginsHandler(ctx *gin.Context) {
	out, err := c.service.RescanPlugins(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// putPluginHandler: PUT /admin/plugins/{plugin} (API 1.61) — 403 before the body is read.
func (c *controller) putPluginHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.PluginPut](ctx)
	var out dto.Plugin
	if err == nil {
		out, err = c.service.PutPlugin(ctx.Request.Context(), caller, ctx.Param("plugin"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// removePluginHandler: DELETE /admin/plugins/{plugin} (API 1.61) — 204.
func (c *controller) removePluginHandler(ctx *gin.Context) {
	noContent(ctx, c.service.RemovePlugin(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("plugin")))
}

// addPluginProviderHandler: POST /admin/plugins/{plugin}/provider (API 1.61) — 201; 403 before the body is read.
func (c *controller) addPluginProviderHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.PluginProviderCreate](ctx)
	var out dto.Provider
	if err == nil {
		out, err = c.service.AddPluginProvider(ctx.Request.Context(), caller, ctx.Param("plugin"), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// ------------------------------------------------------------------ models, model jobs, the hosts admin (API 1.16)

// adminBody is strictBody behind the admin check: 403 before the body is read.
func adminBody[B any](ctx *gin.Context) (common.Caller, *B, error) {
	caller := common.MustCaller(ctx)
	if !caller.IsAdmin() {
		return caller, nil, errAdmin
	}
	body, err := strictBody[B](ctx, false)
	return caller, body, err
}

// accepted answers 202 for a new job, 200 for the same unfinished one.
func accepted(created bool) int {
	if created {
		return http.StatusAccepted
	}
	return http.StatusOK
}

// listModelsHandler: GET /models.
func (c *controller) listModelsHandler(ctx *gin.Context) {
	out, err := c.service.ListModels(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// turnModelOffHandler: PUT /models/{model}/off — 204 (API 1.161).
func (c *controller) turnModelOffHandler(ctx *gin.Context) {
	if err := c.service.TurnModelOff(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("model")); err != nil {
		network.SendMixedError(ctx, err)
		return
	}
	ctx.Status(http.StatusNoContent)
}

// turnModelOnHandler: DELETE /models/{model}/off — 204 (API 1.161).
func (c *controller) turnModelOnHandler(ctx *gin.Context) {
	if err := c.service.TurnModelOn(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("model")); err != nil {
		network.SendMixedError(ctx, err)
		return
	}
	ctx.Status(http.StatusNoContent)
}

// downloadModelHandler: POST /admin/models/{model}/download — 202 queued, 200 the same unfinished job.
func (c *controller) downloadModelHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.ModelDownload](ctx)
	var out dto.ModelJob
	created := false
	if err == nil {
		out, created, err = c.service.DownloadModel(ctx.Request.Context(), caller, ctx.Param("model"), body)
	}
	reply(ctx, accepted(created), out, err)
}

// deleteModelHandler: DELETE /admin/models/{model}?host=&variant=&addon=.
func (c *controller) deleteModelHandler(ctx *gin.Context) {
	var variant, addon *string
	if v, ok := ctx.GetQuery("variant"); ok {
		variant = &v
	}
	if v, ok := ctx.GetQuery("addon"); ok {
		addon = &v
	}
	out, created, err := c.service.DeleteModel(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("model"), ctx.Query("host"), variant, addon,
		ctx.QueryArray("folder"))
	reply(ctx, accepted(created), out, err)
}

// deleteSharedLoraHandler: DELETE /admin/loras/{lora_id}?host=.
func (c *controller) deleteSharedLoraHandler(ctx *gin.Context) {
	out, created, err := c.service.DeleteSharedLora(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("lora_id"), ctx.Query("host"))
	reply(ctx, accepted(created), out, err)
}

// listModelJobsHandler: GET /admin/model-jobs?host=&active=.
func (c *controller) listModelJobsHandler(ctx *gin.Context) {
	out, err := c.service.ListModelJobs(ctx.Request.Context(), common.MustCaller(ctx), ctx.Query("host"), ctx.Query("active"))
	reply(ctx, http.StatusOK, out, err)
}

// getModelJobHandler: GET /admin/model-jobs/{job_id}.
func (c *controller) getModelJobHandler(ctx *gin.Context) {
	out, err := c.service.GetModelJob(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("job_id"))
	reply(ctx, http.StatusOK, out, err)
}

// cancelModelJobHandler: POST /admin/model-jobs/{job_id}/cancel.
func (c *controller) cancelModelJobHandler(ctx *gin.Context) {
	out, err := c.service.CancelModelJob(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("job_id"))
	reply(ctx, http.StatusOK, out, err)
}

// adminUnloadHandler: POST /admin/hosts/{host}/unload — 202.
func (c *controller) adminUnloadHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.HostUnload](ctx)
	var out dto.HostUnloadAccepted
	if err == nil {
		out, err = c.service.AdminUnload(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// putHostSettingsHandler: PUT /admin/hosts/{host}/settings.
func (c *controller) putHostSettingsHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.HostSettingsPut](ctx)
	var out dto.HostSettings
	if err == nil {
		out, err = c.service.PutHostSettings(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// putHostFoldersHandler: PUT /admin/hosts/{host}/folders (API 1.78).
func (c *controller) putHostFoldersHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.ModelFoldersPut](ctx)
	var out dto.HostSettings
	if err == nil {
		out, err = c.service.PutHostFolders(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// storageHandler: GET /storage (API 1.167).
func (c *controller) storageHandler(ctx *gin.Context) {
	out, err := c.service.Storage(ctx.Request.Context(), common.MustCaller(ctx))
	reply(ctx, http.StatusOK, out, err)
}

// measureStorageHandler: POST /admin/storage/measure (API 1.167) — 202; the body is optional.
func (c *controller) measureStorageHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	body, err := &dto.StorageMeasure{}, error(nil)
	if !caller.IsAdmin() {
		err = errAdmin
	} else if ctx.Request.ContentLength != 0 {
		body, err = strictBody[dto.StorageMeasure](ctx, false)
	}
	var out dto.StorageAsked
	if err == nil {
		out, err = c.service.AskStorage(ctx.Request.Context(), caller, deref(body.Host), "measure")
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// clearCachesHandler: POST /admin/storage/clear-caches (API 1.167) — 202.
func (c *controller) clearCachesHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.StorageClear](ctx)
	var out dto.StorageAsked
	if err == nil {
		out, err = c.service.AskStorage(ctx.Request.Context(), caller, body.Host, "clear")
	}
	reply(ctx, http.StatusAccepted, out, err)
}

// putHostPinsHandler: PUT /admin/hosts/{host}/pins.
func (c *controller) putHostPinsHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.HostPins](ctx)
	var out dto.HostSettings
	if err == nil {
		out, err = c.service.PutHostPins(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// addHostHandler: POST /admin/hosts (API 1.173) — 201.
func (c *controller) addHostHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.HostAdd](ctx)
	var out dto.HostCommand
	if err == nil {
		out, err = c.service.AddHost(ctx.Request.Context(), caller, body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// hostCommandHandler: POST /admin/hosts/{host}/command (API 1.173) — 201; the body is optional.
func (c *controller) hostCommandHandler(ctx *gin.Context) {
	caller := common.MustCaller(ctx)
	body, err := &dto.HostCommandPost{}, error(nil)
	if !caller.IsAdmin() {
		err = errAdmin
	} else if ctx.Request.ContentLength != 0 {
		body, err = strictBody[dto.HostCommandPost](ctx, false)
	}
	var out dto.HostCommand
	if err == nil {
		out, err = c.service.HostCommand(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusCreated, out, err)
}

// labelHostHandler: PATCH /admin/hosts/{host} (API 1.173).
func (c *controller) labelHostHandler(ctx *gin.Context) {
	caller, body, err := adminBody[dto.HostLabelPut](ctx)
	var out dto.HostLabel
	if err == nil {
		out, err = c.service.LabelHost(ctx.Request.Context(), caller, ctx.Param("host"), body)
	}
	reply(ctx, http.StatusOK, out, err)
}

// removeHostHandler: DELETE /admin/hosts/{host} (API 1.173) — 204.
func (c *controller) removeHostHandler(ctx *gin.Context) {
	noContent(ctx, c.service.RemoveHost(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("host")))
}
