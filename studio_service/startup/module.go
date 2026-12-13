package startup

import (
	"context"
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/helmstudio/helmgo/micro"
	"github.com/helmstudio/helmgo/middleware"
	"github.com/helmstudio/helmgo/network"
	"github.com/helmstudio/helmgo/storage"

	"github.com/helmstudio/studio_service/api/gallery"
	"github.com/helmstudio/studio_service/api/lora"
	"github.com/helmstudio/studio_service/api/studio"
	"github.com/helmstudio/studio_service/common"
	"github.com/helmstudio/studio_service/registry"
)

// Module is what the router is built from: Run fills it for production, tests pass their own parts.
type Module struct {
	db               *pgxpool.Pool
	signer           *common.Signer
	registry         *registry.Registry
	cancel           studio.Cancel
	authentication   network.AuthenticationProvider
	recheck          studio.Recheck  // the token check an open event stream repeats
	shutdown         <-chan struct{} // closes when the service stops, which ends open SSE streams
	health           micro.Controller
	maxBody          int64                                                      // bytes
	store            storage.Store                                              // read to check uploads and reference images
	stateGet         studio.StateGet                                            // pipelines.state.get (a row's checkpoint state)
	memory           studio.MemoryAsk                                           // pipelines.memory (a pipeline's memory)
	dispatcher       *studio.Dispatcher                                         // positions use its skip counts; nil in tests
	remoteModels     bool                                                       // the deployment's remote switch (API 1.15)
	pluginDirs       []string                                                   // where plugins are read (API 1.61)
	userPluginDir    string                                                     // ~/.helm/plugins as mounted (API 1.64)
	mediaTools       string                                                     // media-tools' address (API 1.160)
	providerTest     studio.ProviderTestAsk                                     // pipelines.providers.test
	providerKey      studio.ProviderKeyAsk                                      // pipelines.providers.key (API 1.51)
	providerKeyWrite studio.ProviderKeyWriteAsk                                 // pipelines.providers.key.write (API 1.52)
	pluginKey        studio.PluginKeyAsk                                        // runner.plugins.key.<host> (API 1.73)
	foldersCheck     studio.FoldersCheckAsk                                     // runner.folders.check.<host> (API 1.78)
	storageAsk       studio.StorageAsk                                          // runner.storage.<host> (API 1.167)
	judgeTest        studio.JudgeTestAsk                                        // pipelines.judge.test (API 1.28)
	assistantMemory  studio.AssistantMemoryAsk                                  // pipelines.assistant.memory (API 1.44)
	assistantCache   studio.AssistantCacheAsk                                   // pipelines.assistant.cache (API 1.66)
	lookup           studio.Lookup                                              // a server provider's host name (nil: the system resolver)
	purge            func(ctx context.Context, subject string) error            // a CMD subject's messages (API 1.16)
	putSettings      func(ctx context.Context, host string, value []byte) error // KV host_settings (API 1.16)
	settings         *studio.Service                                            // the service Controllers built (it publishes the host settings at start)
}

// RootMiddlewares returns the middlewares in load order. The body limit comes before the guard, so 411 and 413 come
// before 401. The guard covers all of /v1/ as a root middleware, so an unknown /v1 path without a token is 401, not
// 404. /health needs no Bearer token.
func (m *Module) RootMiddlewares() []network.RootMiddleware {
	return []network.RootMiddleware{
		middleware.NewErrorCatcher(), // must be first
		middleware.NewNotFound(),
		middleware.NewBodyLimit(func(string) int64 { return m.maxBody }),
		middleware.NewPrefixGuard("/v1/", m.guard(m.authentication.Middleware())),
	}
}

// guard is the /v1/ guard: a user's token, except under /v1/studio/plugin/ (API 1.70), where only a plugin call's pass
// is taken (contracts/README.md, Plugins: takes). Neither opens the other's routes.
func (m *Module) guard(user gin.HandlerFunc) gin.HandlerFunc {
	return func(ctx *gin.Context) {
		if !strings.HasPrefix(ctx.Request.URL.Path, "/v1/studio/plugin/") {
			user(ctx)
			return
		}
		caller, err := m.settings.PluginCaller(ctx.Request.Context(), network.BearerToken(ctx))
		switch {
		case studio.IsPassError(err):
			network.SendError(ctx, http.StatusUnauthorized, "invalid or expired plugin pass")
		case err != nil:
			network.SendError(ctx, http.StatusServiceUnavailable, "could not check the pass; try again")
		default:
			common.SetCaller(ctx, caller)
		}
	}
}

// Controllers returns every controller, each a micro.Controller as gomicro's are.
func (m *Module) Controllers() []micro.Controller {
	service := studio.NewService(m.db, m.signer, m.registry, m.cancel, m.store)
	service.SetStateGet(m.stateGet)
	service.SetMemory(m.memory)
	service.SetDispatcher(m.dispatcher)
	service.SetRemote(m.remoteModels)
	service.SetPluginDirs(m.pluginDirs)
	service.SetUserPluginDir(m.userPluginDir)
	service.SetProviderTest(m.providerTest)
	service.SetProviderKey(m.providerKey)
	service.SetProviderKeyWrite(m.providerKeyWrite)
	service.SetPluginKey(m.pluginKey)
	service.SetFoldersCheck(m.foldersCheck)
	service.SetStorageAsk(m.storageAsk)
	service.SetJudgeTest(m.judgeTest)
	service.SetLookup(m.lookup)
	service.SetModelOps(m.purge, m.putSettings)
	m.settings = service
	service.SetAssistantMemory(m.assistantMemory)
	service.SetAssistantCache(m.assistantCache)
	galleryService := gallery.NewService(m.db, m.signer, m.store, m.registry, service.FindWorkflow)
	galleryService.SetOffers(service.Offerable)
	galleryService.SetMediaTools(m.mediaTools)
	galleryService.SetMeasure(func(ctx context.Context, owner string, ids []string) string {
		return studio.MeasureFacts(ctx, m.db, m.registry, owner, ids)
	})
	galleryService.SetDeleted(service.FillDeleted) // API 1.168: a Slow-mo fill version's clips back to their original
	api := []micro.Controller{
		studio.NewController(service, m.recheck, m.shutdown),
		gallery.NewController(galleryService),
		lora.NewController(lora.NewService(m.db, m.signer, m.store, m.registry)),
	}
	// the assistant's read tools ask these routes in process (API 1.44)
	local, err := common.LocalEngine(api[0], api[1], api[2])
	if err != nil {
		panic(err) // network.NewRouter fails only on a malformed trusted proxy; LocalEngine passes none
	}
	service.SetLocal(local)
	return append([]micro.Controller{m.health}, api...)
}
