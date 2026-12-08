"""Build a transformers-5 + MPS/CPU-ready copy of Unlimited-SVG's remote code.
usage: patch.py <weights dir> <out dir>   (weights symlinked, .py files copied and patched)"""
import shutil, sys
from pathlib import Path
src, dst = Path(sys.argv[1]), Path(sys.argv[2])
dst.mkdir(parents=True, exist_ok=True)
for f in src.iterdir():
    t = dst / f.name
    if t.is_symlink() or t.is_file(): t.unlink()
    if f.suffix == ".py": shutil.copy(f, t)
    else: t.symlink_to(f)

def sub(name, pairs):
    p = dst / name; s = p.read_text()
    for a, b in pairs:
        assert a in s, f"{name}: missing {a!r}"
        s = s.replace(a, b)
    p.write_text(s)

MHA = '''
class MHAEagerAttention(nn.Module):
    """transformers 4.46 LlamaAttention (MHA, rope theta from config), rewritten for the v5 Cache API."""
    def __init__(self, config, layer_idx):
        super().__init__()
        self.layer_idx = layer_idx
        self.num_heads = config.num_attention_heads
        self.head_dim = config.hidden_size // self.num_heads
        bias = getattr(config, "attention_bias", False)
        self.q_proj = nn.Linear(config.hidden_size, config.hidden_size, bias=bias)
        self.k_proj = nn.Linear(config.hidden_size, config.hidden_size, bias=bias)
        self.v_proj = nn.Linear(config.hidden_size, config.hidden_size, bias=bias)
        self.o_proj = nn.Linear(config.hidden_size, config.hidden_size, bias=bias)
        self.theta = getattr(config, "rope_theta", 10000.0)  # no buffer: v5 meta-init leaves buffers garbage

    def forward(self, hidden_states, attention_mask=None, position_ids=None, past_key_value=None, **kwargs):
        b, n, _ = hidden_states.shape
        q, k, v = (p(hidden_states).view(b, n, self.num_heads, self.head_dim).transpose(1, 2) for p in (self.q_proj, self.k_proj, self.v_proj))
        inv_freq = 1.0 / (self.theta ** (torch.arange(0, self.head_dim, 2, dtype=torch.float, device=q.device) / self.head_dim))
        freqs = position_ids[:, :, None].float() * inv_freq[None, None, :]
        emb = torch.cat((freqs, freqs), dim=-1)
        cos, sin = emb.cos().to(q.dtype)[:, None], emb.sin().to(q.dtype)[:, None]
        rot = lambda x: torch.cat((-x[..., x.shape[-1] // 2:], x[..., : x.shape[-1] // 2]), dim=-1)
        q, k = q * cos + rot(q) * sin, k * cos + rot(k) * sin
        if past_key_value is not None:
            k, v = past_key_value.update(k, v, self.layer_idx)
        w = torch.matmul(q, k.transpose(2, 3)) / math.sqrt(self.head_dim)
        if attention_mask is not None:
            w = w + attention_mask[:, :, :, : k.shape[-2]]
        w = nn.functional.softmax(w, dim=-1, dtype=torch.float32).to(q.dtype)
        out = torch.matmul(w, v).transpose(1, 2).reshape(b, n, -1)
        return self.o_proj(out), None, past_key_value

'''

sub("modeling_deepseekv2.py", [
    ("from transformers.utils.import_utils import is_torch_fx_available\n", ""),
    ("self.padding_idx = config.pad_token_id", "self.padding_idx = getattr(config, 'pad_token_id', None)"),
    ("if is_torch_fx_available():", "if False:"),
    ("from transformers.models.llama.modeling_llama import (\n    LlamaAttention,\n    # LlamaFlashAttention2\n)\n", ""),
    ("from transformers.modeling_utils import PreTrainedModel\n",
     "from transformers.modeling_utils import PreTrainedModel\nfrom transformers.generation import GenerationMixin\n"),
    ("ATTENTION_CLASSES = {", MHA + "ATTENTION_CLASSES = {"),
    ('"mha_eager": LlamaAttention,', '"mha_eager": MHAEagerAttention,'),
    ("past_key_value.get_usable_length(kv_seq_len, self.layer_idx)", "past_key_value.get_seq_length(self.layer_idx)"),
    ("                past_key_values = DynamicCache.from_legacy_cache(past_key_values)",
     "                past_key_values = DynamicCache()  # v5: no legacy tuples"),
    ("past_key_values.get_usable_length(seq_length)", "past_key_values.get_seq_length()"),
    ("next_decoder_cache.to_legacy_cache()\n                if use_legacy_cache\n                else next_decoder_cache",
     "next_decoder_cache"),
    ("past_length = past_key_values.seen_tokens", "past_length = past_key_values.get_seq_length()"),
    ("max_cache_length = past_key_values.get_max_length()", "max_cache_length = None"),
    ("class DeepseekV2ForCausalLM(DeepseekV2PreTrainedModel):", "class DeepseekV2ForCausalLM(DeepseekV2PreTrainedModel, GenerationMixin):"),
])
# v5 builds the model on the meta device: buffers missing from the checkpoint (CLIP position_ids) come back garbage
sub("deepencoder.py", [
    ("get_abs_pos(self.position_embedding(self.position_ids), embeddings.size(1))",
     "get_abs_pos(self.position_embedding(torch.arange(self.num_positions, device=embeddings.device)[None]), embeddings.size(1))"),
])
# v5 configs are dataclasses: the custom __init__ (and its defaults) is bypassed, so keys missing from
# config.json vanish. Restore the defaults as plain (unannotated) class attributes.
sub("configuration_deepseek_v2.py", [
    ('    keys_to_ignore_at_inference = ["past_key_values"]',
     '''    keys_to_ignore_at_inference = ["past_key_values"]
    ep_size = 1; routed_scaling_factor = 1.0; moe_layer_freq = 1; norm_topk_prob = False
    scoring_func = "softmax"; aux_loss_alpha = 0.001; seq_aux = True; hidden_act = "silu"
    initializer_range = 0.02; rms_norm_eps = 1e-6; use_cache = True; pad_token_id = None
    pretraining_tp = 1; tie_word_embeddings = False; rope_theta = 10000.0; rope_scaling = None
    attention_bias = False; attention_dropout = 0.0'''),
])
sub("modeling_unlimitedsvg.py", [
    # v5 generate passes full-length position_ids each step: keep only the new tokens' positions
    ("        cache_position = torch.arange(past_length, past_length + position_ids.shape[-1]",
     "        if position_ids is None:\n            position_ids = torch.arange(past_length, past_length + input_ids.shape[1], device=input_ids.device)[None]\n"
     "        position_ids = position_ids[:, -input_ids.shape[1]:]\n"
     "        cache_position = torch.arange(past_length, past_length + position_ids.shape[-1]"),
    # masked_scatter_ returns garbage indices on MPS (torch 2.15): plain boolean index assignment instead
    ("inputs_embeds[idx].masked_scatter_(images_seq_mask[idx].unsqueeze(-1).cuda(), images_in_this_batch)",
     "inputs_embeds[idx][images_seq_mask[idx].to(inputs_embeds.device)] = images_in_this_batch.to(inputs_embeds.dtype)"),
    ("past_length = past_key_values.seen_tokens", "past_length = past_key_values.get_seq_length()"),
    ("max_cache_length = past_key_values.get_max_length()", "max_cache_length = None"),
])
print("patched", dst)
