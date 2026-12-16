package studio

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"github.com/helmstudio/helmgo/network"

	"github.com/helmstudio/studio_service/api/mixer"
	"github.com/helmstudio/studio_service/api/studio/dto"
	"github.com/helmstudio/studio_service/common"
)

// mountMixer registers the Mixer's routes (API 1.148, plan 64 phase 2).
func (c *controller) mountMixer(group *gin.RouterGroup) {
	group.GET("/mixer/mixes", func(ctx *gin.Context) {
		if page, ok := pageOr422(ctx, MaxMixes); ok {
			out, err := c.service.ListMixes(ctx.Request.Context(), common.MustCaller(ctx), page)
			reply(ctx, http.StatusOK, out, err)
		}
	})
	group.POST("/mixer/mixes", func(ctx *gin.Context) { // an empty body is an empty mix
		body, err := optionalBody[dto.MixCreate](ctx)
		var out dto.Mix
		if body == nil {
			body = &dto.MixCreate{}
		}
		if err == nil {
			out, err = c.service.CreateMix(ctx.Request.Context(), common.MustCaller(ctx), body)
		}
		reply(ctx, http.StatusCreated, out, err)
	})
	group.GET("/mixer/mixes/:id", func(ctx *gin.Context) {
		out, err := c.service.GetMix(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"))
		reply(ctx, http.StatusOK, out, err)
	})
	group.PATCH("/mixer/mixes/:id", idBody(c.service.PatchMix, http.StatusOK))
	group.DELETE("/mixer/mixes/:id", func(ctx *gin.Context) {
		noContent(ctx, c.service.DeleteMix(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id")))
	})
	group.POST("/mixer/mixes/:id/edits", idBody(c.service.EditMix, http.StatusOK))
	group.GET("/mixer/mixes/:id/revisions", func(ctx *gin.Context) {
		var before *int
		limit := 20
		for name, set := range map[string]func(int){"before": func(v int) { before = &v }, "limit": func(v int) { limit = v }} {
			if text, ok := ctx.GetQuery(name); ok {
				v, err := strconv.Atoi(text)
				if err != nil || v < 1 || (name == "limit" && v > 100) {
					network.SendMixedError(ctx, network.NewUnprocessableError("before must be a revision and limit 1 to 100", nil))
					return
				}
				set(v)
			}
		}
		out, err := c.service.ListMixRevisions(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), before, limit)
		reply(ctx, http.StatusOK, out, err)
	})
	group.POST("/mixer/mixes/:id/restore", idBody(c.service.RestoreMix, http.StatusOK))
	group.POST("/mixer/mixes/:id/undo", idBody(c.service.UndoMix, http.StatusOK))
	group.POST("/mixer/mixes/:id/redo", idBody(c.service.RedoMix, http.StatusOK))
	group.POST("/mixer/mixes/:id/render", idBody(c.service.RenderMix, http.StatusAccepted))         // API 1.149
	group.POST("/mixer/mixes/:id/regenerate", idBody(c.service.RegenerateMix, http.StatusAccepted)) // API 1.155
	group.POST("/mixer/mixes/:id/stretch", idBody(c.service.StretchMix, http.StatusAccepted))       // API 1.174
	group.DELETE("/mixer/mixes/:id/regenerate/:regen", func(ctx *gin.Context) {
		noContent(ctx, c.service.StopRegenerate(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), ctx.Param("regen")))
	})
	group.GET("/mixer/mixes/:id/frame", func(ctx *gin.Context) {
		at, err := strconv.ParseFloat(ctx.Query("at"), 64)
		if err != nil || at < 0 || at > mixer.MaxSeconds {
			network.SendMixedError(ctx, network.NewUnprocessableError("at is mix seconds, 0 to 3600", nil))
			return
		}
		out, err := c.service.MixFrame(ctx.Request.Context(), common.MustCaller(ctx), ctx.Param("id"), at)
		reply(ctx, http.StatusOK, out, err)
	})
}
