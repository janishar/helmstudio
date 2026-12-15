package studio

import (
	"context"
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
	ctx := context.Background()
	pw := newSecret()
	if len(pw) != 43 || strings.ContainsAny(pw, "+/=") {
		t.Fatal(pw)
	}
	h, _ := hashPassword(ctx, pw)
	if !strings.HasPrefix(h, "$argon2id$v=19$m=19456,t=2,p=1$") || strings.Contains(h, pw) {
		t.Fatal(h)
	}
	check := func(pw, phc string) bool { ok, _ := checkPassword(ctx, pw, phc); return ok }
	h2, _ := hashPassword(ctx, pw)
	if !check(pw, h) || check(pw+"x", h) || check(pw, "garbage") || h2 == h {
		t.Fatal("check")
	}
	// all slots busy: a check waits, and ends with its ctx (never a refusal of a right password)
	for range cap(argonSlots) {
		argonSlots <- struct{}{}
	}
	short, cancel := context.WithTimeout(ctx, 50*time.Millisecond)
	defer cancel()
	if ok, err := checkPassword(short, pw, h); ok || err == nil {
		t.Fatal("waits for a slot", ok, err)
	}
	go func() { time.Sleep(50 * time.Millisecond); <-argonSlots }()
	if ok, err := checkPassword(ctx, pw, h); !ok || err != nil {
		t.Fatal("a freed slot", ok, err)
	}
	for range cap(argonSlots) - 1 {
		<-argonSlots
	}
}

func TestValidLinkAndRef(t *testing.T) {
	for _, ok := range []string{"192.168.1.20", "100.64.3.9", "10.0.0.2", "studio-mac.local", "Mac.tail1234.ts.net", "mac"} {
		if _, valid := ValidLink(ok); !valid {
			t.Fatal(ok)
		}
	}
	if a, _ := ValidLink(" Mac.Local "); a != "mac.local" {
		t.Fatal(a)
	}
	for _, bad := range []string{"", " ", "0.0.0.0", "0.1.2.3", "255.255.255.255", "224.0.0.1", "256.1.1.1", "1.2.3",
		"1.2.3.4.5", "::", "::1", "fe80::1", "*", "a b", "a/b", "mac:4443", "x;rm", "-a.local", "a..local", "1.2.3.4.5.6"} {
		if _, valid := ValidLink(bad); valid {
			t.Fatal(bad)
		}
	}
	for _, ok := range []string{"main", "v0.1.0-alpha.18", "feat/hosts-add_x", strings.Repeat("a", 64)} {
		if !ValidJoinRef(ok) {
			t.Fatal(ok)
		}
	}
	for _, bad := range []string{"", "-b", "--upload-pack=x", "a b", "a;b", "a$b", strings.Repeat("a", 65), "main\n"} {
		if ValidJoinRef(bad) {
			t.Fatal(bad)
		}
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
