#define NOMINMAX
#include <windows.h>
#include <windowsx.h>
#include <d3d12.h>
#include <dxgi1_6.h>
#include <d3dcompiler.h>
#include <DirectXMath.h>
#include <wrl/client.h>
#include <algorithm>
#include <cmath>
#include <cstring>
#include <cstdio>
#include <filesystem>
#include <fstream>
#include <stdexcept>
#include <string>

using Microsoft::WRL::ComPtr;
using namespace DirectX;
constexpr UINT W = 1280, H = 720;
constexpr DXGI_FORMAT format = DXGI_FORMAT_R8G8B8A8_UNORM;
UINT displayMode = 1;
constexpr DXGI_FORMAT outputs[] = {format, DXGI_FORMAT_R16G16B16A16_FLOAT,
                                   DXGI_FORMAT_R32_FLOAT, DXGI_FORMAT_R16G16_FLOAT};
constexpr UINT pixelBytes[] = {4,8,4,4};
struct Camera {
    XMFLOAT4X4 vp;
    XMFLOAT3 eye;
    float aspect;
    XMFLOAT4X4 previous;
    XMFLOAT2 viewport;
    UINT mode, moved;
    XMFLOAT4 lens;
};
static_assert(sizeof(Camera) == 44*4);
float yaw = .76f, pitch = .14f, radius = 7.05f;

void check(HRESULT hr) {
    if (FAILED(hr)) {
        char msg[64];
        sprintf_s(msg, "DirectX failure 0x%08lX", hr);
        throw std::runtime_error(msg);
    }
}

ComPtr<ID3DBlob> shader(const char* entry, const char* target) {
    ComPtr<ID3DBlob> code, errors;
    HRESULT hr = D3DCompileFromFile(L"../studio.hlsl", nullptr, nullptr, entry, target,
                                    D3DCOMPILE_ENABLE_STRICTNESS, 0, &code, &errors);
    if (errors) std::fputs(static_cast<char*>(errors->GetBufferPointer()), stderr);
    check(hr);
    return code;
}

using Resource = ComPtr<ID3D12Resource>;
struct Studio {
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    ComPtr<IDXGISwapChain3> swap;
    ComPtr<ID3D12DescriptorHeap> rtv, dsv, srv;
    Resource colors[2], multisample, depth, geometry, guides[3], readback[4];
    XMFLOAT4X4 lastVP{};
    bool history = false;
    D3D12_CPU_DESCRIPTOR_HANDLE colorHandle(UINT index) {
        auto h = rtv->GetCPUDescriptorHandleForHeapStart();
        h.ptr += index * device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
        return h;
    }
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> car, studio, resolve;
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    UINT64 serial = 0;
    UINT vertices = 0, indices = 0;
    static constexpr UINT stride = 12 * sizeof(float);

    Resource resource(D3D12_HEAP_TYPE type, D3D12_RESOURCE_DESC desc, D3D12_RESOURCE_STATES state) {
        D3D12_HEAP_PROPERTIES heap{};
        heap.Type = type;
        Resource result;
        check(device->CreateCommittedResource(&heap, D3D12_HEAP_FLAG_NONE, &desc, state,
                                              nullptr, IID_PPV_ARGS(&result)));
        return result;
    }

    Resource buffer(UINT bytes, D3D12_HEAP_TYPE type, D3D12_RESOURCE_STATES state) {
        D3D12_RESOURCE_DESC desc{};
        desc.Dimension = D3D12_RESOURCE_DIMENSION_BUFFER;
        desc.Width = bytes;
        desc.Height = desc.SampleDesc.Count = 1;
        desc.DepthOrArraySize = desc.MipLevels = 1;
        desc.Layout = D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
        return resource(type, desc, state);
    }

    void load() {
        std::ifstream input;
        input.exceptions(std::ios::failbit | std::ios::badbit);
        input.open("aventador.bin", std::ios::binary);
        UINT header[3];
        input.read(reinterpret_cast<char*>(header), sizeof(header));
        vertices = header[1];
        indices = header[2];
        if (header[0] != 0x314d5653 || !vertices || !indices || vertices > 5000000 ||
            indices > 15000000 || indices % 3) throw std::runtime_error("Invalid mesh header");
        UINT bytes = vertices * stride + indices * 4;
        geometry = buffer(bytes, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_STATE_GENERIC_READ);
        void* data;
        D3D12_RANGE empty{};
        check(geometry->Map(0, &empty, &data));
        input.read(static_cast<char*>(data), bytes);
        geometry->Unmap(0, nullptr);
    }

    void pipelines() {
        D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,2,0,0,0};
        D3D12_ROOT_PARAMETER params[2]{};
        params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
        params[0].Constants.Num32BitValues = sizeof(Camera)/4;
        params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        params[1].DescriptorTable = {1,&range};
        params[1].ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_ROOT_SIGNATURE_DESC desc{};
        desc.Flags = D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT;
        desc.NumParameters = 2;
        desc.pParameters = params;
        ComPtr<ID3DBlob> bytes;
        check(D3D12SerializeRootSignature(&desc, D3D_ROOT_SIGNATURE_VERSION_1, &bytes, nullptr));
        check(device->CreateRootSignature(0, bytes->GetBufferPointer(), bytes->GetBufferSize(),
                                          IID_PPV_ARGS(&root)));
        D3D12_GRAPHICS_PIPELINE_STATE_DESC p{};
        p.pRootSignature = root.Get();
        p.SampleMask = UINT_MAX;
        p.RasterizerState.FillMode = D3D12_FILL_MODE_SOLID;
        p.RasterizerState.CullMode = D3D12_CULL_MODE_NONE;
        p.RasterizerState.DepthClipEnable = TRUE;
        p.BlendState.RenderTarget[0].RenderTargetWriteMask = D3D12_COLOR_WRITE_ENABLE_ALL;
        p.PrimitiveTopologyType = D3D12_PRIMITIVE_TOPOLOGY_TYPE_TRIANGLE;
        p.NumRenderTargets = 1;
        p.RTVFormats[0] = outputs[1];
        p.DSVFormat = DXGI_FORMAT_D32_FLOAT;
        p.SampleDesc.Count = 4;
        auto make = [&](const char* vertex, const char* pixel, ID3D12PipelineState** state) {
            auto vs = shader(vertex, "vs_5_0"), ps = shader(pixel, "ps_5_0");
            p.VS = {vs->GetBufferPointer(), vs->GetBufferSize()};
            p.PS = {ps->GetBufferPointer(), ps->GetBufferSize()};
            check(device->CreateGraphicsPipelineState(&p, IID_PPV_ARGS(state)));
        };
        p.DepthStencilState.DepthEnable = TRUE;
        p.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ALL;
        p.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_ALWAYS;
        make("studioVS", "studioPS", &studio);
        const D3D12_INPUT_ELEMENT_DESC layout[] = {
            {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"NORMAL", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 12, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"COLOR", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 24, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"TEXCOORD", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 36, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0}
        };
        p.InputLayout = {layout, 4};
        p.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_LESS;
        make("carVS", "carPS", &car);
        p.InputLayout = {};
        p.DepthStencilState = {};
        p.DSVFormat = DXGI_FORMAT_UNKNOWN;
        p.SampleDesc.Count = 1;
        p.NumRenderTargets = 4;
        std::copy_n(outputs, 4, p.RTVFormats);
        make("studioVS", "resolvePS", &resolve);
    }

    explicit Studio(HWND window) {
        ComPtr<IDXGIFactory6> factory;
        check(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)));
        ComPtr<IDXGIAdapter1> adapter;
        check(factory->EnumAdapterByGpuPreference(0, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,
                                                  IID_PPV_ARGS(&adapter)));
        DXGI_ADAPTER_DESC1 info{};
        check(adapter->GetDesc1(&info));
        std::printf("D3D12 adapter: %ls\n", info.Description);
        check(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&device)));
        D3D12_COMMAND_QUEUE_DESC q{};
        check(device->CreateCommandQueue(&q, IID_PPV_ARGS(&queue)));
        check(device->CreateCommandAllocator(q.Type, IID_PPV_ARGS(&allocator)));
        check(device->CreateCommandList(0, q.Type, allocator.Get(), nullptr, IID_PPV_ARGS(&list)));
        check(list->Close());
        check(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
        D3D12_DESCRIPTOR_HEAP_DESC heap{};
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_RTV;
        heap.NumDescriptors = 6; // MSAA color, three guides, two swap-chain buffers
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&rtv)));
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_DSV;
        heap.NumDescriptors = 1;
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&dsv)));
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
        heap.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
        heap.NumDescriptors = 2;
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&srv)));
        D3D12_RESOURCE_DESC image{};
        image.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        image.Width = W;
        image.Height = H;
        image.DepthOrArraySize = image.MipLevels = 1;
        image.SampleDesc.Count = 4;
        image.Format = DXGI_FORMAT_R32_TYPELESS;
        image.Flags = D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL;
        depth = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_DEPTH_WRITE);
        D3D12_DEPTH_STENCIL_VIEW_DESC ds{};
        ds.Format = DXGI_FORMAT_D32_FLOAT;
        ds.ViewDimension = D3D12_DSV_DIMENSION_TEXTURE2DMS;
        device->CreateDepthStencilView(depth.Get(), &ds, dsv->GetCPUDescriptorHandleForHeapStart());
        image.Format = outputs[1];
        image.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
        multisample = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_RENDER_TARGET);
        device->CreateRenderTargetView(multisample.Get(), nullptr, rtv->GetCPUDescriptorHandleForHeapStart());
        auto input = srv->GetCPUDescriptorHandleForHeapStart();
        D3D12_SHADER_RESOURCE_VIEW_DESC sample{};
        sample.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2DMS;
        sample.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        sample.Format = outputs[1];
        device->CreateShaderResourceView(multisample.Get(), &sample, input);
        input.ptr += device->GetDescriptorHandleIncrementSize(heap.Type);
        sample.Format = DXGI_FORMAT_R32_FLOAT;
        device->CreateShaderResourceView(depth.Get(), &sample, input);
        image.SampleDesc.Count = 1;
        for (UINT j=0; j<3; ++j) {
            image.Format = outputs[j+1];
            guides[j] = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_COMMON);
            device->CreateRenderTargetView(guides[j].Get(), nullptr, colorHandle(j+1));
        }
        if (window) {
            DXGI_SWAP_CHAIN_DESC1 sc{};
            sc.Width = W;
            sc.Height = H;
            sc.Format = format;
            sc.BufferCount = 2;
            sc.SampleDesc.Count = 1;
            sc.BufferUsage = DXGI_USAGE_RENDER_TARGET_OUTPUT;
            sc.SwapEffect = DXGI_SWAP_EFFECT_FLIP_DISCARD;
            ComPtr<IDXGISwapChain1> chain;
            check(factory->CreateSwapChainForHwnd(queue.Get(), window, &sc, nullptr, nullptr, &chain));
            check(factory->MakeWindowAssociation(window, DXGI_MWA_NO_ALT_ENTER));
            check(chain.As(&swap));
            for (UINT i = 0; i < 2; ++i) check(swap->GetBuffer(i, IID_PPV_ARGS(&colors[i])));
        } else {
            image.Format = format;
            colors[0] = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_COMMON);
            for (UINT j=0; j<4; ++j)
                readback[j] = buffer(W*H*pixelBytes[j], D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_STATE_COPY_DEST);
        }
        for (UINT j=0; j<(window ? 2u : 1u); ++j)
            device->CreateRenderTargetView(colors[j].Get(), nullptr, colorHandle(4+j));
        load();
        pipelines();
    }

    void draw() {
        UINT i = swap ? swap->GetCurrentBackBufferIndex() : 0;
        check(allocator->Reset());
        check(list->Reset(allocator.Get(), studio.Get()));
        auto transition = [&](ID3D12Resource* res, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to) {
            D3D12_RESOURCE_BARRIER barrier{};
            barrier.Transition.pResource = res;
            barrier.Transition.StateBefore = from;
            barrier.Transition.StateAfter = to;
            list->ResourceBarrier(1, &barrier);
        };
        D3D12_VIEWPORT viewport{0,0,float(W),float(H),0,1};
        D3D12_RECT rect{0,0,W,H};
        list->RSSetViewports(1, &viewport);
        list->RSSetScissorRects(1, &rect);
        auto color = rtv->GetCPUDescriptorHandleForHeapStart(), z = dsv->GetCPUDescriptorHandleForHeapStart();
        list->OMSetRenderTargets(1, &color, FALSE, &z);
        list->ClearDepthStencilView(z, D3D12_CLEAR_FLAG_DEPTH, 1, 0, 0, nullptr);
        Camera camera{};
        camera.aspect = float(W)/H;
        camera.eye = {radius*cosf(pitch)*sinf(yaw), .68f+radius*sinf(pitch), radius*cosf(pitch)*cosf(yaw)};
        auto view = XMMatrixLookAtRH(XMLoadFloat3(&camera.eye), XMVectorSet(0,.68f,0,1), XMVectorSet(0,1,0,0));
        const float fov = XMConvertToRadians(27);
        camera.lens = {.05f,100.f,tanf(.5f*fov),0.f};
        auto projection = XMMatrixPerspectiveFovRH(fov,camera.aspect,camera.lens.x,camera.lens.y);
        XMStoreFloat4x4(&camera.vp, view*projection);
        list->SetGraphicsRootSignature(root.Get());
        camera.previous = history ? lastVP : camera.vp;
        camera.viewport = {float(W),float(H)};
        camera.mode = displayMode;
        camera.moved = std::memcmp(&camera.vp,&camera.previous,sizeof(lastVP)) != 0;
        list->SetGraphicsRoot32BitConstants(0,sizeof(Camera)/4,&camera,0);
        list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        list->DrawInstanced(3,1,0,0);
        list->SetPipelineState(car.Get());
        auto address = geometry->GetGPUVirtualAddress();
        D3D12_VERTEX_BUFFER_VIEW vb{address,vertices*stride,stride};
        D3D12_INDEX_BUFFER_VIEW ib{address+vertices*stride,indices*4,DXGI_FORMAT_R32_UINT};
        list->IASetVertexBuffers(0,1,&vb);
        list->IASetIndexBuffer(&ib);
        list->DrawIndexedInstanced(indices,1,0,0,0);

        // Resolve HDR and display independently. Resolve depth and motion together.
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(multisample.Get(), D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        transition(depth.Get(), D3D12_RESOURCE_STATE_DEPTH_WRITE, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        ID3D12Resource* targets[] = {colors[i].Get(),guides[0].Get(),guides[1].Get(),guides[2].Get()};
        D3D12_CPU_DESCRIPTOR_HANDLE handles[] = {colorHandle(4+i),colorHandle(1),colorHandle(2),colorHandle(3)};
        for (auto* target : targets)
            transition(target, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_RENDER_TARGET);
        list->OMSetRenderTargets(4,handles,FALSE,nullptr);
        ID3D12DescriptorHeap* heaps[] = {srv.Get()};
        list->SetDescriptorHeaps(1,heaps);
        list->SetGraphicsRootDescriptorTable(1,srv->GetGPUDescriptorHandleForHeapStart());
        list->SetPipelineState(resolve.Get());
        list->DrawInstanced(3,1,0,0);
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(multisample.Get(), D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_RENDER_TARGET);
        transition(depth.Get(), D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_DEPTH_WRITE);
        for (UINT j=0; j<4; ++j) {
            auto* target = targets[j];
            if (swap) {
                transition(target, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_COMMON);
                continue;
            }
            transition(target, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_COPY_SOURCE);
            D3D12_TEXTURE_COPY_LOCATION src{}, dst{};
            src.pResource = target;
            dst.pResource = readback[j].Get();
            dst.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
            static_assert(W*4 % D3D12_TEXTURE_DATA_PITCH_ALIGNMENT == 0);
            dst.PlacedFootprint.Footprint = {outputs[j],W,H,1,W*pixelBytes[j]};
            list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
            transition(target, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_COMMON);
        }
        check(list->Close());
        ID3D12CommandList* commands[] = {list.Get()};
        queue->ExecuteCommandLists(1,commands);
        if (swap) check(swap->Present(1,0));
        // One frame in flight. Wait before recycling the allocator or mapping output.
        check(queue->Signal(fence.Get(),++serial));
        check(fence->SetEventOnCompletion(serial,nullptr));
        if (fence->GetCompletedValue()==UINT64_MAX) check(device->GetDeviceRemovedReason());
        lastVP = camera.vp;
        history = true;
    }

    void capture(const std::string& name) {
        draw();
        const char* suffix[] = {".rgba",".hdr16",".depth32",".motion16"};
        for (UINT j=0; j<4; ++j) {
            void* pixels;
            check(readback[j]->Map(0,nullptr,&pixels));
            std::ofstream out(name+suffix[j],std::ios::binary);
            out.write(static_cast<char*>(pixels),W*H*pixelBytes[j]);
            readback[j]->Unmap(0,nullptr);
            if (!out) throw std::runtime_error("Capture write failed");
        }
    }
};

LRESULT CALLBACK windowProc(HWND h, UINT msg, WPARAM w, LPARAM l) {
    static POINT last{};
    switch(msg) {
    case WM_LBUTTONDOWN:
        last = {GET_X_LPARAM(l),GET_Y_LPARAM(l)};
        SetCapture(h);
        return 0;
    case WM_LBUTTONUP:
        ReleaseCapture();
        return 0;
    case WM_MOUSEMOVE:
        if (GetCapture()==h) {
            POINT p{GET_X_LPARAM(l),GET_Y_LPARAM(l)};
            yaw -= (p.x-last.x)*.006f;
            pitch = std::clamp(pitch+(p.y-last.y)*.005f,.015f,1.42f);
            last=p;
            InvalidateRect(h,nullptr,FALSE);
        }
        return 0;
    case WM_MOUSEWHEEL:
        radius=std::clamp(radius-GET_WHEEL_DELTA_WPARAM(w)*.0025f,3.5f,11.f);
        InvalidateRect(h,nullptr,FALSE);
        return 0;
    case WM_KEYDOWN:
        if (w>='1' && w<='4') {
            displayMode=UINT(w-'0');
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w==VK_ESCAPE) DestroyWindow(h);
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(h,msg,w,l);
}

int main(int argc,char** argv) try {
    std::filesystem::current_path(std::filesystem::absolute(argv[0]).parent_path());
    if (argc==2 && std::string(argv[1])=="--capture") {
        Studio studio(nullptr);
        studio.capture("front");
        displayMode=2;
        studio.capture("hdr");
        yaw+=.025f;
        displayMode=4;
        studio.capture("orbit");
        radius-=.2f;
        studio.capture("zoom");
        displayMode=3;
        studio.capture("still");
        yaw=.76f+XM_PI;
        radius=7.05f;
        displayMode=1;
        studio.history=false;
        studio.capture("rear");
        return 0;
    }
    WNDCLASSW wc{};
    wc.hInstance=GetModuleHandleW(nullptr);
    wc.lpfnWndProc=windowProc;
    wc.lpszClassName=L"ShowroomNative";
    wc.hCursor=LoadCursor(nullptr,IDC_ARROW);
    if (!RegisterClassW(&wc)) throw std::runtime_error("RegisterClass failed");
    constexpr DWORD style=WS_CAPTION|WS_SYSMENU|WS_MINIMIZEBOX;
    RECT area{0,0,W,H};
    AdjustWindowRect(&area,style,FALSE);
    HWND h=CreateWindowW(wc.lpszClassName,L"Showroom / D3D12  -  Aventador LP 700-4  |  Drag to orbit, scroll to zoom  |  1 Color  2 HDR  3 Depth  4 Motion",
        style,CW_USEDEFAULT,CW_USEDEFAULT,area.right-area.left,area.bottom-area.top,nullptr,nullptr,wc.hInstance,nullptr);
    if (!h) throw std::runtime_error("CreateWindow failed");
    Studio studio(h);
    if (argc==2 && std::string(argv[1])=="--smoke") {
        studio.draw();
        const float startYaw = yaw;
        SendMessageW(h, WM_LBUTTONDOWN, MK_LBUTTON, MAKELPARAM(100, 100));
        SendMessageW(h, WM_MOUSEMOVE, MK_LBUTTON, MAKELPARAM(150, 115));
        SendMessageW(h, WM_LBUTTONUP, 0, MAKELPARAM(150, 115));
        if (yaw == startYaw) throw std::runtime_error("Orbit input failed");
        const float before = radius;
        SendMessageW(h, WM_MOUSEWHEEL, MAKEWPARAM(0, WHEEL_DELTA), 0);
        if (radius >= before) throw std::runtime_error("Zoom input failed");
        studio.draw();
        std::puts("Swap chain, orbit and zoom passed");
        DestroyWindow(h);
        return 0;
    }
    ShowWindow(h,SW_SHOW);
    MSG msg{};
    while (GetMessageW(&msg,nullptr,0,0)>0) {
        if (msg.message==WM_PAINT && !IsIconic(h)) studio.draw();
        DispatchMessageW(&msg);
    }
    return 0;
} catch(const std::exception& e) {
    std::fprintf(stderr,"%s\n",e.what());
    return 1;
}
