package studio

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/helmstudio/studio_service/api/studio/dto"
)

// The permissions of an app host's user are make-secrets' user_block for it, the inbox under _INBOX_H (plan 83):
// the lists below are user_block's (.tools/make-secrets) for host lab, env torch, copied literally.
func TestRunnerPermissionsAreUserBlocks(t *testing.T) {
	pub := []string{
		"evt.run.lab.>", "dlq.cmd.run.lab.torch", "dlq.cmd.model.lab.torch", "dlq.cmd.media.lab.torch",
		"evt.model.lab.>", "evt.media.lab.>", "$KV.registry.lab.torch.>", "$KV.hosts.lab.torch",
		"$JS.API.INFO", "$JS.API.STREAM.INFO.CMD",
		"$JS.API.CONSUMER.CREATE.CMD.runner-lab-torch.cmd.run.lab.torch", "$JS.API.CONSUMER.INFO.CMD.runner-lab-torch",
		"$JS.API.CONSUMER.MSG.NEXT.CMD.runner-lab-torch", "$JS.ACK.CMD.runner-lab-torch.>",
		"$JS.API.CONSUMER.CREATE.CMD.models-lab-torch.cmd.model.lab.torch", "$JS.API.CONSUMER.INFO.CMD.models-lab-torch",
		"$JS.API.CONSUMER.MSG.NEXT.CMD.models-lab-torch", "$JS.ACK.CMD.models-lab-torch.>",
		"$JS.API.CONSUMER.CREATE.CMD.media-lab-torch.cmd.media.lab.torch", "$JS.API.CONSUMER.INFO.CMD.media-lab-torch",
		"$JS.API.CONSUMER.MSG.NEXT.CMD.media-lab-torch", "$JS.ACK.CMD.media-lab-torch.>",
		"$JS.API.STREAM.INFO.KV_host_settings", "$JS.API.DIRECT.GET.KV_host_settings.$KV.host_settings.lab",
		"$JS.API.CONSUMER.CREATE.KV_host_settings.*.$KV.host_settings.lab", "$JS.API.CONSUMER.INFO.KV_host_settings.>",
		"$JS.API.CONSUMER.DELETE.KV_host_settings.>", "$JS.FC.KV_host_settings.>",
		"$JS.API.STREAM.INFO.KV_registry", "$JS.API.STREAM.INFO.KV_hosts",
		"$JS.API.STREAM.INFO.KV_cancels", "$JS.API.DIRECT.GET.KV_cancels.>", "$JS.FC.KV_cancels.>",
		"$JS.API.CONSUMER.CREATE.KV_cancels", "$JS.API.CONSUMER.CREATE.KV_cancels.>",
		"$JS.API.CONSUMER.INFO.KV_cancels.>", "$JS.API.CONSUMER.DELETE.KV_cancels.>",
	}
	sub := []string{
		"_INBOX_H.runner_lab_torch.>", "runner.unload.lab.torch",
		"$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.CMD.runner-lab-torch",
	}
	p := runnerPermissions("lab", "torch")
	if !slices.Equal([]string(p.Pub.Allow), pub) || !slices.Equal([]string(p.Sub.Allow), sub) {
		t.Fatalf("pub %v\nsub %v", p.Pub.Allow, p.Sub.Allow)
	}
	if len(p.Pub.Deny) != 0 || len(p.Sub.Deny) != 0 || p.Resp == nil || p.Resp.MaxMsgs != 1 || p.Resp.Expires != time.Minute {
		t.Fatal(p)
	}
}

func TestHostEnvs(t *testing.T) {
	if got := hostEnvs("nvidia", false); !slices.Equal(got, []string{"torch", "native"}) {
		t.Fatal(got)
	}
	if got := hostEnvs("mac", true); !slices.Equal(got, []string{"mlx", "torch", "native", "fake"}) {
		t.Fatal(got)
	}
	if got := hostEnvs("mac", false); !slices.Equal(got, []string{"mlx", "torch", "native"}) {
		t.Fatal("fake must not stick:", got)
	}
}

func TestPasswordHash(t *testing.T) {
	pw := newSecret()
	if len(pw) != 43 || strings.ContainsAny(pw, "+/=") {
		t.Fatal(pw)
	}
	h := hashPassword(pw)
	if !strings.HasPrefix(h, "$argon2id$v=19$m=19456,t=2,p=1$") || strings.Contains(h, pw) {
		t.Fatal(h)
	}
	if !checkPassword(pw, h) || checkPassword(pw+"x", h) || checkPassword(pw, "garbage") || hashPassword(pw) == h {
		t.Fatal("check")
	}
}

func TestThrottle(t *testing.T) {
	var th throttle
	now := time.Now()
	for range throttlePerUser {
		if th.blocked("runner_lab_torch", now) {
			t.Fatal("early")
		}
		th.fail("runner_lab_torch", now)
	}
	if !th.blocked("runner_lab_torch", now) || th.blocked("runner_x_torch", now) {
		t.Fatal("per user")
	}
	if th.blocked("runner_lab_torch", now.Add(time.Minute)) {
		t.Fatal("a minute later")
	}
	for i := range throttleAll {
		th.fail("u"+string(rune('a'+i%26)), now)
	}
	if !th.blocked("anyone", now) {
		t.Fatal("global cap")
	}
}

func TestJoinCommand(t *testing.T) {
	s := &Service{appHosts: &AppHosts{Ref: "v0.1.0-alpha.18", Link: "studio.tail1.ts.net"}}
	line, stack := s.joinCommand("nvidia", "tunnel", &dto.HostSSH{Target: "ali@203.0.113.7", Port: 2222}, "hj_x.lab.ff")
	if line != "git clone -b v0.1.0-alpha.18 https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_x.lab.ff" ||
		stack == nil || *stack != ".tools/gpu-host-tunnel start ali@203.0.113.7 2222" {
		t.Fatal(line, stack)
	}
	line, stack = s.joinCommand("mac", "direct", nil, "hj_x.lab.ff")
	if line != "xcode-select -p >/dev/null || xcode-select --install; git clone -b v0.1.0-alpha.18 https://github.com/janishar/helmstudio && cd helmstudio && .tools/join-host hj_x.lab.ff --stack studio.tail1.ts.net" || stack != nil {
		t.Fatal(line, stack)
	}
}
