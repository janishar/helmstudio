"""BS-RoFormer (band-split RoPE transformer, Lu et al. 2023, arXiv 2309.02612) for inference: our own code, written
from the paper and the published checkpoints' layout so BS-Roformer-SW's state dict loads by name (plan 64, owner
2026-12-08: "our own code"). Only what inference needs: no training losses, no linear-attention or skip-connection
variants (BS-Roformer-SW's config has neither).

The model: the STFT of each channel, its bins cut into bands (`freqs_per_bands`, both channels' real and imaginary
parts of a band together), each band projected to `dim`; `depth` blocks of a transformer across time (per band) then
one across bands (per frame), each with rotary positions; a mask per stem and band (an MLP + GLU) multiplied into the
complex STFT; the inverse STFT per stem.

Keys (as the checkpoint): layers.<i>.<0 time | 1 freq>.layers.<j>.<0 attention | 1 feed-forward>…, final_norm,
band_split.to_features.<band>.<0 norm | 1 linear>, mask_estimators.<stem>.to_freqs.<band>.0.<0 | 2 linear>."""

import itertools
import math

import torch
import torch.nn.functional as F
import yaml
from einops import pack, rearrange, unpack
from rotary_embedding_torch import RotaryEmbedding
from torch import nn


class RMSNorm(nn.Module):
    def __init__(self, dim: int) -> None:
        super().__init__()
        self.scale = dim**0.5
        self.gamma = nn.Parameter(torch.ones(dim))

    def forward(self, x):
        return F.normalize(x, dim=-1) * self.scale * self.gamma


class FeedForward(nn.Module):
    def __init__(self, dim: int, mult: int = 4) -> None:
        super().__init__()
        inner = dim * mult  # net.<1>, net.<4>: the checkpoint keeps the dropouts' places
        self.net = nn.Sequential(RMSNorm(dim), nn.Linear(dim, inner), nn.GELU(), nn.Dropout(0.0),
                                 nn.Linear(inner, dim), nn.Dropout(0.0))  # fmt: skip

    def forward(self, x):
        return self.net(x)


class Attention(nn.Module):
    """Pre-norm self-attention with rotary positions and a sigmoid gate per head."""

    def __init__(self, dim: int, heads: int, dim_head: int, rotary: RotaryEmbedding) -> None:
        super().__init__()
        self.heads, self.rotary_embed = heads, rotary
        inner = heads * dim_head
        self.norm = RMSNorm(dim)
        self.to_qkv = nn.Linear(dim, inner * 3, bias=False)
        self.to_gates = nn.Linear(dim, heads)
        self.to_out = nn.Sequential(nn.Linear(inner, dim, bias=False), nn.Dropout(0.0))

    def forward(self, x):
        x = self.norm(x)
        q, k, v = rearrange(self.to_qkv(x), "b n (qkv h d) -> qkv b h n d", qkv=3, h=self.heads)
        q, k = self.rotary_embed.rotate_queries_or_keys(q), self.rotary_embed.rotate_queries_or_keys(k)
        out = F.scaled_dot_product_attention(q, k, v)
        out = out * rearrange(self.to_gates(x), "b n h -> b h n 1").sigmoid()
        return self.to_out(rearrange(out, "b h n d -> b n (h d)"))


class Transformer(nn.Module):
    def __init__(self, dim: int, depth: int, heads: int, dim_head: int, rotary: RotaryEmbedding, mult: int) -> None:
        super().__init__()
        self.layers = nn.ModuleList(
            nn.ModuleList([Attention(dim, heads, dim_head, rotary), FeedForward(dim, mult)]) for _ in range(depth)
        )

    def forward(self, x):
        for attn, ff in self.layers:
            x = attn(x) + x
            x = ff(x) + x
        return x


class BandSplit(nn.Module):
    def __init__(self, dim: int, dims_in: tuple[int, ...]) -> None:
        super().__init__()
        self.dims_in = dims_in
        self.to_features = nn.ModuleList(nn.Sequential(RMSNorm(d), nn.Linear(d, dim)) for d in dims_in)

    def forward(self, x):
        return torch.stack([f(b) for b, f in zip(x.split(self.dims_in, dim=-1), self.to_features)], dim=-2)


def mlp(dim_in: int, dim_out: int, hidden: int, depth: int) -> nn.Sequential:
    dims = (dim_in, *(hidden,) * (depth - 1), dim_out)
    layers: list[nn.Module] = []
    for i, (a, b) in enumerate(itertools.pairwise(dims)):
        layers.append(nn.Linear(a, b))
        if i < len(dims) - 2:
            layers.append(nn.Tanh())
    return nn.Sequential(*layers)


class MaskEstimator(nn.Module):
    def __init__(self, dim: int, dims_in: tuple[int, ...], depth: int, expansion: int) -> None:
        super().__init__()
        self.to_freqs = nn.ModuleList(
            nn.Sequential(mlp(dim, d * 2, dim * expansion, depth), nn.GLU(dim=-1)) for d in dims_in
        )

    def forward(self, x):
        return torch.cat([f(b) for b, f in zip(x.unbind(dim=-2), self.to_freqs)], dim=-1)


class BSRoformer(nn.Module):
    def __init__(self, dim: int, depth: int, freqs_per_bands: tuple[int, ...], *, stereo: bool = True,
                 num_stems: int = 1, time_transformer_depth: int = 1, freq_transformer_depth: int = 1,
                 dim_head: int = 64, heads: int = 8, stft_n_fft: int = 2048, stft_hop_length: int = 512,
                 stft_win_length: int = 2048, stft_normalized: bool = False, mask_estimator_depth: int = 2,
                 mlp_expansion_factor: int = 4, ff_mult: int = 4) -> None:  # fmt: skip
        super().__init__()
        self.channels = 2 if stereo else 1
        time_rotary, freq_rotary = RotaryEmbedding(dim=dim_head), RotaryEmbedding(dim=dim_head)
        self.layers = nn.ModuleList(
            nn.ModuleList([Transformer(dim, time_transformer_depth, heads, dim_head, time_rotary, ff_mult),
                           Transformer(dim, freq_transformer_depth, heads, dim_head, freq_rotary, ff_mult)])
            for _ in range(depth)
        )  # fmt: skip
        self.final_norm = RMSNorm(dim)
        self.stft = {"n_fft": stft_n_fft, "hop_length": stft_hop_length, "win_length": stft_win_length,
                     "normalized": stft_normalized}  # fmt: skip
        if sum(freqs_per_bands) != stft_n_fft // 2 + 1:
            raise ValueError(f"the bands cover {sum(freqs_per_bands)} bins, the STFT has {stft_n_fft // 2 + 1}")
        dims_in = tuple(2 * f * self.channels for f in freqs_per_bands)
        self.band_split = BandSplit(dim, dims_in)
        self.mask_estimators = nn.ModuleList(
            MaskEstimator(dim, dims_in, mask_estimator_depth, mlp_expansion_factor) for _ in range(num_stems)
        )

    def forward(self, audio):
        """(batch, channels, samples) → (batch, stems, channels, samples)."""
        dev, n = audio.device, audio.shape[-1]
        cpu = dev.type == "mps"  # ponytail: complex STFT on MPS is patchy across torch builds; both transforms on CPU
        window = torch.hann_window(self.stft["win_length"], device="cpu" if cpu else dev)
        x, shape = pack([audio.cpu() if cpu else audio], "* t")
        spec = torch.view_as_real(torch.stft(x, **self.stft, window=window, return_complex=True)).to(dev)
        (spec,) = unpack(spec, shape, "* f t c")  # (b, s, f, t, 2)
        spec = rearrange(spec, "b s f t c -> b (f s) t c")  # each bin's channels side by side, as the bands cut them
        x = self.band_split(rearrange(spec, "b f t c -> b t (f c)"))  # (b, t, bands, dim)
        for time_tf, freq_tf in self.layers:
            x = rearrange(x, "b t f d -> b f t d")
            x, ps = pack([x], "* t d")
            (x,) = unpack(time_tf(x), ps, "* t d")
            x = rearrange(x, "b f t d -> b t f d")
            x, ps = pack([x], "* f d")
            (x,) = unpack(freq_tf(x), ps, "* f d")
        x = self.final_norm(x)
        mask = torch.stack([m(x) for m in self.mask_estimators], dim=1)
        mask = torch.view_as_complex(rearrange(mask, "b n t (f c) -> b n f t c", c=2).contiguous())
        spec = torch.view_as_complex(spec.contiguous())[:, None] * mask  # (b, n, f·s, t)
        spec = rearrange(spec, "b n (f s) t -> (b n s) f t", s=self.channels)
        out = torch.istft(spec.cpu() if cpu else spec, **self.stft, window=window, length=n)
        return rearrange(out, "(b n s) t -> b n s t", s=self.channels, n=len(self.mask_estimators))


class _Loader(yaml.SafeLoader):
    """The configs' `!!python/tuple` read as lists; nothing else beyond safe YAML."""


_Loader.add_constructor("tag:yaml.org,2002:python/tuple", lambda loader, node: loader.construct_sequence(node))
MODEL_KEYS = ("dim", "depth", "stereo", "num_stems", "time_transformer_depth", "freq_transformer_depth", "dim_head",
              "heads", "stft_n_fft", "stft_hop_length", "stft_win_length", "stft_normalized", "mask_estimator_depth",
              "mlp_expansion_factor")  # fmt: skip


def load(ckpt: str, config: str):
    """(the model with its weights, the stems in the model's order, the chunk in samples) from a checkpoint and its
    MSST config. Refuses a checkpoint whose weights do not fit by name and shape (rotary tables aside: rebuilt)."""
    with open(config) as f:
        conf = yaml.load(f, Loader=_Loader)  # _Loader is a SafeLoader
    m = conf["model"]
    if m.get("linear_transformer_depth") or m.get("skip_connection"):
        raise ValueError("this BS-Roformer config needs layers this code does not have")
    model = BSRoformer(freqs_per_bands=tuple(m["freqs_per_bands"]), **{k: m[k] for k in MODEL_KEYS if k in m})
    state = torch.load(ckpt, map_location="cpu", weights_only=True)
    state = state.get("state_dict", state.get("state", state))
    missing, unexpected = model.load_state_dict(state, strict=False)
    bad = [k for k in [*missing, *unexpected] if "rotary_embed" not in k]
    if bad:
        raise ValueError(f"{len(bad)} weights do not fit by name, the first {bad[0]}")
    names = conf["training"]["instruments"]
    return model, names, int(conf.get("inference", {}).get("chunk_size") or conf["audio"]["chunk_size"])


def window(chunk: int, fade: int) -> torch.Tensor:
    w = torch.ones(chunk)
    w[:fade], w[-fade:] = torch.linspace(0, 1, fade), torch.linspace(1, 0, fade)
    return w


def separate(model, mix, chunk: int, dev, tell, overlap: int = 2):
    """(channels, samples) float numpy → (stems, channels, samples) numpy: chunks of `chunk` samples every chunk /
    overlap, faded in and out over a tenth (not at the ends), summed and divided by the fades' weight; the ends
    reflect-padded so the first and last samples sit inside a chunk."""
    x = torch.from_numpy(mix)
    n, step, fade = x.shape[1], chunk // overlap, chunk // 10
    border = chunk - step
    padded = n > 2 * border
    if padded:
        x = F.pad(x[None], (border, border), mode="reflect")[0]
    total = x.shape[1]
    starts = list(range(0, total, step))
    out, weight, w = None, torch.zeros(total), window(chunk, fade)
    for k, i in enumerate(starts, 1):
        part = x[:, i : i + chunk]
        size = part.shape[1]
        if size < chunk:
            mode = "reflect" if size > chunk // 2 + 1 else "constant"
            part = F.pad(part[None], (0, chunk - size), mode=mode)[0]
        with torch.no_grad():
            y = model(part[None].to(dev))[0].float().cpu()  # (stems, channels, chunk)
        out = torch.zeros(y.shape[0], y.shape[1], total) if out is None else out
        here = w.clone()
        if i == 0:
            here[:fade] = 1
        if i + step >= total:
            here[-fade:] = 1
        out[..., i : i + size] += y[..., :size] * here[:size]
        weight[i : i + size] += here[:size]
        tell(k, len(starts))
    out = out / weight.clamp(min=1e-8)
    return (out[..., border:-border] if padded else out).numpy()


def _self_check() -> None:
    """A tiny random model: the shapes round-trip, a state dict reloads by name, and the overlap-add of a model that
    passes its input through gives the input back (the fades sum to one)."""
    tiny = BSRoformer(dim=16, depth=1, freqs_per_bands=(2, 2, 4, 9), num_stems=2, dim_head=8, heads=2,
                      stft_n_fft=32, stft_hop_length=8, stft_win_length=32)  # fmt: skip
    y = tiny(torch.randn(1, 2, 400))
    assert y.shape == (1, 2, 2, 400), y.shape
    again = BSRoformer(dim=16, depth=1, freqs_per_bands=(2, 2, 4, 9), num_stems=2, dim_head=8, heads=2,
                       stft_n_fft=32, stft_hop_length=8, stft_win_length=32)  # fmt: skip
    missing, unexpected = again.load_state_dict(tiny.state_dict(), strict=False)
    assert not [k for k in [*missing, *unexpected] if "rotary_embed" not in k]

    class Same(nn.Module):
        def forward(self, a):
            return torch.stack([a[0], a[0] * 0.5])[None]

    mix = torch.randn(2, 5000).numpy()
    got = separate(Same(), mix, 1000, "cpu", lambda k, n: None)
    assert got.shape == (2, 2, 5000) and math.isclose(float(abs(got[0] - mix).max()), 0, abs_tol=1e-4)
    assert float(abs(got[1] - mix * 0.5).max()) < 1e-4


if __name__ == "__main__":
    _self_check()
    print("roformer ok")
