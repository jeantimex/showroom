#pragma once
#include <d3d12.h>
#include <DirectXMath.h>
#include <memory>

bool probeStreamline(ID3D12Device* device, UINT width, UINT height);

struct DlssFrame {
    ID3D12GraphicsCommandList* list;
    ID3D12Resource *color, *depth, *motion, *output;
    DirectX::XMFLOAT4X4 view, projection, previous;
    DirectX::XMFLOAT2 jitter;
    float nearZ, farZ, fov;
    bool reset, quality;
};

struct Dlss {
    UINT qualityWidth=0, qualityHeight=0;
    virtual ~Dlss() = default;
    virtual bool upgrade(void** swapChain) = 0;
    virtual bool resize(UINT width, UINT height) = 0;
    virtual bool evaluate(const DlssFrame& frame) = 0;
};
std::unique_ptr<Dlss> createDlss(ID3D12Device* device, UINT width, UINT height);
