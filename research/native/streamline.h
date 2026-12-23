#pragma once
#include <d3d12.h>
#include <DirectXMath.h>
#include <memory>

bool probeStreamline(ID3D12Device* device, UINT width, UINT height);

struct DlaaFrame {
    ID3D12GraphicsCommandList* list;
    ID3D12Resource *color, *depth, *motion, *output;
    DirectX::XMFLOAT4X4 view, projection, previous;
    DirectX::XMFLOAT2 jitter;
    float nearZ, farZ, fov;
    bool reset;
};

struct Dlaa {
    virtual ~Dlaa() = default;
    virtual bool upgrade(void** swapChain) = 0;
    virtual bool evaluate(const DlaaFrame& frame) = 0;
};
std::unique_ptr<Dlaa> createDlaa(ID3D12Device* device, UINT width, UINT height);
