package studio

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/helmgo/utility"

	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/api/studio/message"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/gen"
)

// mountCode registers the code shot routes (API 1.137; contracts/README.md "Code shots: the writer").
func (c *controller) mountCode(group *gin.RouterGroup) {
	group.POST("/code/shots", func(ctx *gin.Context) {
		body, err := strictBody[dto.CodeShot](ctx, false)
		if err != nil {
			sendError(ctx, err)
			return
		}
		plan, run, err := c.service.CodeShot(ctx.Request.Context(), common.MustCaller(ctx), body)
		if plan != nil {
			reply(ctx, http.StatusOK, plan, err)
			return
		}
		reply(ctx, http.StatusAccepted, run, err)
	})
	group.GET("/code/styles", func(ctx *gin.Context) {
		out, err := c.service.CodeStyles(ctx.Request.Context(), common.MustCaller(ctx))
		reply(ctx, http.StatusOK, out, err)
	})
	group.GET("/code/styles/:pack/:name/guide", func(ctx *gin.Context) { // alpha.11 row 18: Open guide
		out, err := c.service.CodeStyleGuide(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("pack"), ctx.Param("name"))
		reply(ctx, http.StatusOK, out, err)
	})
	group.POST("/runs/:id/code", func(ctx *gin.Context) {
		body, err := strictBody[dto.CodeGo](ctx, false)
		if err != nil {
			sendError(ctx, err)
			return
		}
		out, err := c.service.CodeGo(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
		reply(ctx, http.StatusAccepted, out, err)
	})
	group.POST("/takes/:id/code-edit", func(ctx *gin.Context) { // plan 59 phase 4
		body, err := strictBody[dto.CodeEdit](ctx, false)
		if err != nil {
			sendError(ctx, err)
			return
		}
		plan, run, err := c.service.TakeCodeEdit(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), body)
		if plan != nil {
			reply(ctx, http.StatusOK, plan, err)
			return
		}
		reply(ctx, http.StatusAccepted, run, err)
	})
	group.GET("/takes/:id/code", func(ctx *gin.Context) {
		out, err := c.service.TakeCode(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
		reply(ctx, http.StatusOK, out, err)
	})
}

// codeEvent decodes a code event and checks it names the run its subject names (evt.code.<run_id>.<kind>).
func codeEvent[D any](msg *micro.NatsJetStreamMessage, runID func(D) string) (*gen.Message[D], bool) {
	event, err := micro.JsonToMsg[gen.Message[D]](msg.Data())
	if err != nil {
		micro.TermNatsJetStreamMessage(msg, err)
		return nil, false
	}
	parts := strings.Split(msg.Subject(), ".")
	if event.JobID == nil || len(parts) != 4 || parts[2] != *event.JobID || runID(event.Data) != *event.JobID ||
		!utility.IsUUID(*event.JobID) {
		micro.AckNatsJetStreamMessage(msg) // not an event of the run its subject names: dropped
		return nil, false
	}
	return event, true
}

// codeHandler applies one kind of code event.
func codeHandler[D any](runID func(D) string, apply func(context.Context, string, D) error) micro.NatsJetStreamHandlerFunc {
	return func(ctx context.Context, msg *micro.NatsJetStreamMessage) {
		event, ok := codeEvent(msg, runID)
		if !ok {
			return
		}
		if err := apply(ctx, event.OwnerID, event.Data); err != nil {
			micro.NakNatsJetStreamMessage(ctx, msg, err)
			return
		}
		micro.AckNatsJetStreamMessage(msg)
	}
}

// MountCode registers the handlers of pipelines' evt.code.<run_id>.{step,done,failed} (durable studio-code).
func (p *Projector) MountCode(group *micro.NatsJetStreamGroup) {
	group.AddHandler("evt.code.*.step", codeHandler(func(d message.CodeStep) string { return d.RunID }, p.ApplyCodeStep))
	group.AddHandler("evt.code.*.done", codeHandler(func(d message.CodeDone) string { return d.RunID }, p.ApplyCodeDone))
	group.AddHandler("evt.code.*.failed", codeHandler(func(d message.CodeFailed) string { return d.RunID }, p.ApplyCodeFailed))
}
