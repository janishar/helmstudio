package studio

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"encoding/xml"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	v4 "github.com/aws/aws-sdk-go-v2/aws/signer/v4"
	"github.com/nats-io/nats.go"
)

// IAM is SeaweedFS's embedded IAM API on the S3 endpoint (plan 83 Build notes: CreateUser, CreateAccessKey,
// PutUserPolicy inline, ListAccessKeys, DeleteAccessKey, DeleteUser, ListUsers all proven on 4.53), called with the
// stack's admin key. An app host's identity is runner-<host>, with make-secrets' runner policy inline. Replies hold a
// secret key: they are never logged.
type IAM struct {
	Endpoint, Region, Key, Secret, Bucket string
	HTTP                                  *http.Client // nil: a 10 s client
}

// iamReply is every IAM answer used here.
type iamReply struct {
	Error struct {
		Code    string `xml:"Code"`
		Message string `xml:"Message"`
	} `xml:"Error"`
	Users []string `xml:"ListUsersResult>Users>member>UserName"`
	Keys  []string `xml:"ListAccessKeysResult>AccessKeyMetadata>member>AccessKeyId"`
	Key   struct {
		ID     string `xml:"AccessKeyId"`
		Secret string `xml:"SecretAccessKey"`
	} `xml:"CreateAccessKeyResult>AccessKey"`
}

// call posts one IAM action, signed (SigV4, service iam).
func (c *IAM) call(ctx context.Context, action string, params map[string]string) (iamReply, error) {
	var out iamReply
	form := url.Values{"Action": {action}, "Version": {"2010-05-08"}}
	for k, v := range params {
		form.Set(k, v)
	}
	body := form.Encode()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(c.Endpoint, "/")+"/", strings.NewReader(body))
	if err != nil {
		return out, err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=utf-8")
	sum := sha256.Sum256([]byte(body))
	creds := aws.Credentials{AccessKeyID: c.Key, SecretAccessKey: c.Secret}
	if err := v4.NewSigner().SignHTTP(ctx, creds, req, hex.EncodeToString(sum[:]), "iam", c.Region, time.Now()); err != nil {
		return out, err
	}
	client := c.HTTP
	if client == nil {
		client = &http.Client{Timeout: 10 * time.Second}
	}
	resp, err := client.Do(req)
	if err != nil {
		return out, fmt.Errorf("iam %s: %w", action, err)
	}
	defer resp.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	_ = xml.Unmarshal(raw, &out)
	if resp.StatusCode >= 300 || out.Error.Code != "" {
		return out, fmt.Errorf("iam %s: %d %s %s", action, resp.StatusCode, out.Error.Code, out.Error.Message)
	}
	return out, nil
}

// iamUser is an app host's storage identity.
func iamUser(host string) string { return "runner-" + host }

// Exists says whether the identity runner-<host> exists already.
func (c *IAM) Exists(ctx context.Context, host string) (bool, error) {
	r, err := c.call(ctx, "ListUsers", nil)
	return slices.Contains(r.Users, iamUser(host)), err
}

// keyIDs are user's key ids.
func (c *IAM) keyIDs(ctx context.Context, user string) ([]string, error) {
	r, err := c.call(ctx, "ListAccessKeys", map[string]string{"UserName": user})
	return r.Keys, err
}

// deleteKeys deletes keys of user.
func (c *IAM) deleteKeys(ctx context.Context, user string, keys []string) error {
	for _, k := range keys {
		if _, err := c.call(ctx, "DeleteAccessKey", map[string]string{"UserName": user, "AccessKeyId": k}); err != nil {
			return err
		}
	}
	return nil
}

// DropKeys deletes keys of runner-<host> (a rotate's older keys, once the join is saved; or its new one when not).
func (c *IAM) DropKeys(ctx context.Context, host string, keys []string) error {
	return c.deleteKeys(ctx, iamUser(host), keys)
}

// policy is make-secrets' runner policy for the bucket: get under u/ and the packs' looks and voices, put only
// where a runner writes, list the bucket's unfinished multipart uploads (a retried upload aborts its own leftover
// parts); never delete or list objects.
func (c *IAM) policy() string {
	a := "arn:aws:s3:::" + c.Bucket
	doc := map[string]any{"Version": "2012-10-17", "Statement": []any{
		map[string]any{"Effect": "Allow", "Action": []string{"s3:GetObject"},
			"Resource": []string{a + "/u/*", a + "/packs/*/looks/*", a + "/packs/*/voices/*"}},
		map[string]any{"Effect": "Allow", "Action": []string{"s3:PutObject", "s3:AbortMultipartUpload", "s3:ListMultipartUploadParts"},
			"Resource": []string{a + "/u/*/runs/*", a + "/u/*/exports/*", a + "/u/*/frames/*", a + "/u/*/llm/thumbs/*",
				a + "/u/*/thumbs/*", a + "/packs/*/looks/*", a + "/packs/*/voices/*"}},
		map[string]any{"Effect": "Allow", "Action": []string{"s3:ListBucketMultipartUploads"}, "Resource": []string{a}},
	}}
	raw, _ := json.Marshal(doc)
	return string(raw)
}

// Rotate makes runner-<host> (when missing) with the runner policy and one new key; its older keys stay (old) until
// the caller drops them (DropKeys), so a failed re-join keeps the host working.
func (c *IAM) Rotate(ctx context.Context, host string) (key, secret string, old []string, err error) {
	user := iamUser(host)
	exists, err := c.Exists(ctx, host)
	if err == nil && !exists {
		_, err = c.call(ctx, "CreateUser", map[string]string{"UserName": user})
	}
	if err == nil && exists {
		old, err = c.keyIDs(ctx, user)
	}
	if err == nil {
		_, err = c.call(ctx, "PutUserPolicy", map[string]string{"UserName": user, "PolicyName": "runner", "PolicyDocument": c.policy()})
	}
	// the join reply's patterns (req.hosts.join): a key that does not fit (SeaweedFS's secrets may hold / or +) is
	// deleted and made again
	for range 20 {
		if err != nil {
			return "", "", nil, err
		}
		var r iamReply
		if r, err = c.call(ctx, "CreateAccessKey", map[string]string{"UserName": user}); err != nil {
			continue
		}
		if keyPattern.MatchString(r.Key.ID) && secretPattern.MatchString(r.Key.Secret) {
			return r.Key.ID, r.Key.Secret, old, nil
		}
		if r.Key.ID == "" {
			err = fmt.Errorf("iam CreateAccessKey: no key in the answer")
		} else {
			_, err = c.call(ctx, "DeleteAccessKey", map[string]string{"UserName": user, "AccessKeyId": r.Key.ID})
		}
	}
	return "", "", nil, cmpErr(err, fmt.Errorf("iam CreateAccessKey: no key fits the join reply's pattern"))
}

var (
	keyPattern    = regexp.MustCompile(`^[A-Za-z0-9]{16,128}$`)
	secretPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{32,128}$`)
)

// Remove deletes runner-<host>'s keys, policy and user; a missing user is done.
func (c *IAM) Remove(ctx context.Context, host string) error {
	user := iamUser(host)
	exists, err := c.Exists(ctx, host)
	if err != nil || !exists {
		return err
	}
	keys, err := c.keyIDs(ctx, user)
	if err == nil {
		err = c.deleteKeys(ctx, user, keys)
	}
	if err != nil {
		return err
	}
	_, _ = c.call(ctx, "DeleteUserPolicy", map[string]string{"UserName": user, "PolicyName": "runner"}) // DeleteUser takes it too
	_, err = c.call(ctx, "DeleteUser", map[string]string{"UserName": user})
	return err
}

// NatsKick closes the live connections of users on every server, through the system account user hostkick (publish
// only $SYS.REQ.SERVER.PING.CONNZ and $SYS.REQ.SERVER.*.KICK; nc's inbox prefix _INBOX_hostkick).
func NatsKick(nc *nats.Conn) func(ctx context.Context, users []string) error {
	return func(ctx context.Context, users []string) error {
		inbox := nc.NewInbox()
		sub, err := nc.SubscribeSync(inbox)
		if err != nil {
			return err
		}
		defer func() { _ = sub.Unsubscribe() }()
		for _, u := range users {
			req, _ := json.Marshal(map[string]any{"user": u, "limit": 1024})
			if err := nc.PublishRequest("$SYS.REQ.SERVER.PING.CONNZ", inbox, req); err != nil {
				return err
			}
		}
		// ponytail: every server answers within a second (one server here); a slower one's connections stay until
		// they reconnect, which the callout refuses
		deadline := time.Now().Add(time.Second)
		for {
			m, err := sub.NextMsg(time.Until(deadline))
			if err != nil {
				return nil
			}
			var cz struct {
				Server struct {
					ID string `json:"id"`
				} `json:"server"`
				Data struct {
					Conns []struct {
						Cid uint64 `json:"cid"`
					} `json:"connections"`
				} `json:"data"`
			}
			if json.Unmarshal(m.Data, &cz) != nil || cz.Server.ID == "" {
				continue
			}
			for _, c := range cz.Data.Conns {
				body, _ := json.Marshal(map[string]uint64{"cid": c.Cid})
				if _, err := nc.RequestWithContext(ctx, "$SYS.REQ.SERVER."+cz.Server.ID+".KICK", body); err != nil {
					return fmt.Errorf("kick %d: %w", c.Cid, err)
				}
			}
		}
	}
}
