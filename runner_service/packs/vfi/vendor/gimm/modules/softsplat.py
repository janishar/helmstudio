"""Forward splatting (softmax splatting, Niklaus and Liu, CVPR 2020) in plain PyTorch, in place of GIMM-VFI's cupy
kernel (modules/softsplat.py upstream: CUDA only). Forward only (inference): each input pixel is pushed along its flow
and added bilinearly into its four target neighbours, exactly as upstream's `softsplat_out` kernel (non-finite
targets dropped, out-of-frame corners dropped); the atomicAdd is a scatter (index_add_). Runs on MPS, CPU and CUDA.
`softsplat()` keeps upstream's modes and normalisation."""

import torch


def _splat(ten_in: torch.Tensor, flow: torch.Tensor) -> torch.Tensor:
    n, c, h, w = ten_in.shape
    ys, xs = torch.meshgrid(
        torch.arange(h, device=flow.device, dtype=flow.dtype),
        torch.arange(w, device=flow.device, dtype=flow.dtype),
        indexing="ij",
    )
    fx = xs + flow[:, 0]  # (n, h, w)
    fy = ys + flow[:, 1]
    ok = torch.isfinite(fx) & torch.isfinite(fy)
    fx = torch.where(ok, fx, torch.zeros_like(fx))
    fy = torch.where(ok, fy, torch.zeros_like(fy))
    x0, y0 = fx.floor(), fy.floor()
    x1, y1 = x0 + 1, y0 + 1
    out = ten_in.new_zeros(n, c, h * w)
    src = ten_in.reshape(n, c, h * w)
    for cx, cy, wt in (
        (x0, y0, (x1 - fx) * (y1 - fy)),
        (x1, y0, (fx - x0) * (y1 - fy)),
        (x0, y1, (x1 - fx) * (fy - y0)),
        (x1, y1, (fx - x0) * (fy - y0)),
    ):
        inside = ok & (cx >= 0) & (cx < w) & (cy >= 0) & (cy < h)
        idx = (cy.clamp(0, h - 1) * w + cx.clamp(0, w - 1)).long().reshape(n, 1, h * w).expand(n, c, h * w)
        val = src * (wt * inside).reshape(n, 1, h * w).to(src.dtype)
        out.scatter_add_(2, idx, val)
    return out.reshape(n, c, h, w)


def softsplat(tenIn, tenFlow, tenMetric, strMode, return_norm=False):
    mode, *eps = strMode.split("-")
    assert mode in ["sum", "avg", "linear", "softmax"]
    if mode == "avg":
        tenIn = torch.cat([tenIn, tenIn.new_ones([tenIn.shape[0], 1, tenIn.shape[2], tenIn.shape[3]])], 1)
    elif mode == "linear":
        tenIn = torch.cat([tenIn * tenMetric, tenMetric], 1)
    elif mode == "softmax":
        tenIn = torch.cat([tenIn * tenMetric.exp(), tenMetric.exp()], 1)

    tenOut = _splat(tenIn.float(), tenFlow.float()).to(tenIn.dtype)  # upstream casts to float32 (custom_fwd)

    if mode != "sum":
        tenNormalize = tenOut[:, -1:, :, :]
        if not eps or eps[0] == "addeps":
            tenNormalize = tenNormalize + 0.0000001
        elif eps[0] == "zeroeps":
            tenNormalize = torch.where(tenNormalize == 0.0, torch.ones_like(tenNormalize), tenNormalize)
        elif eps[0] == "clipeps":
            tenNormalize = tenNormalize.clip(0.0000001, None)
        if return_norm:
            return tenOut[:, :-1, :, :], tenNormalize
        tenOut = tenOut[:, :-1, :, :] / tenNormalize
    return tenOut
