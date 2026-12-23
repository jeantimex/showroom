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
#include "streamline.h"
#include "status.h"

using Microsoft::WRL::ComPtr;
using namespace DirectX;
struct Resolution { UINT width,height; const char* flag; };
constexpr Resolution sizes[]={{1280,720,"--720p"},{1920,1080,"--1080p"},
                              {2560,1440,"--1440p"},{3840,2160,"--4k"}};
constexpr UINT sizeCount=UINT(std::size(sizes));
UINT requestedSize=0;
float panelScale=1;
constexpr UINT probeLevels = 7;
constexpr UINT floorLevels = 7, floorRT = 7+6*(probeLevels-1), floorSRV = 7+probeLevels-1;
constexpr UINT shadowSRV = floorSRV+2+2*floorLevels, shadowSize = 2048;
constexpr UINT aoRT = floorRT+2*floorLevels, aoSRV = shadowSRV+3;
constexpr UINT historyRT = aoRT+2, guideSRV = aoSRV+2, historySRV = guideSRV+3;
constexpr UINT gradeRT=historyRT+2, gradeSRV=historySRV+3;
constexpr UINT raySRV=gradeSRV+1;
constexpr UINT vehicleSRV=raySRV+4;
constexpr const char* carIds[]={"aventador","model-y","centenario","sf26","bugatti"};
static_assert(std::size(carIds)==std::size(RenderStatus::cars));
UINT selectedCar=0, carCount=0;
bool rayAvailable=false, rayEnabled=false;
int sharpness=54;
bool sharpenEnabled=true;
bool temporalEnabled = true;
bool dlssEnabled = false;
bool dlssAvailable = false;
bool qualityEnabled = false;
bool qualityAvailable = false;
bool showStatus = true, statusDirty = true, nvidiaFallback = false;
constexpr XMFLOAT2 offsets[] = {{0,0},{-.375f,.125f},{.375f,-.125f},{-.125f,-.375f},
    {.125f,.375f},{-.375f,-.125f},{.375f,.125f},{-.125f,.375f},{.125f,-.375f}};
constexpr UINT sampleCount = UINT(std::size(offsets));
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
    XMFLOAT2 jitter;
    UINT accumulated;
    float sharpAmount;
    XMFLOAT2 renderScale;
};
static_assert(sizeof(Camera) == 50*4);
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

ComPtr<ID3D12Device> createDevice(ComPtr<IDXGIFactory6>& factory) {
    check(CreateDXGIFactory2(0, IID_PPV_ARGS(&factory)));
    ComPtr<IDXGIAdapter1> adapter;
    check(factory->EnumAdapterByGpuPreference(0, DXGI_GPU_PREFERENCE_HIGH_PERFORMANCE,
                                              IID_PPV_ARGS(&adapter)));
    DXGI_ADAPTER_DESC1 info{};
    check(adapter->GetDesc1(&info));
    std::printf("D3D12 adapter: %ls\n", info.Description);
    ComPtr<ID3D12Device> device;
    check(D3D12CreateDevice(adapter.Get(), D3D_FEATURE_LEVEL_11_0, IID_PPV_ARGS(&device)));
    return device;
}

struct Studio {
    UINT W=sizes[requestedSize].width, H=sizes[requestedSize].height;
    ComPtr<ID3D12Device> device;
    ComPtr<ID3D12CommandQueue> queue;
    Resource dlssOutput, guides[3];
    // The swap chain proxy must be released before unloading Streamline.
    std::unique_ptr<Dlss> dlss;
    ComPtr<IDXGISwapChain3> swap;
    ComPtr<ID3D12PipelineState> displayPass;
    ComPtr<ID3D12PipelineState> finishPass;
    Resource graded;
    ComPtr<ID3D12PipelineState> statusPass;
    Resource statusBuffer, atlas, vehicleData;
    UINT currentCar=0;
    ComPtr<ID3D12PipelineState> rayCar, rayWindow, rayFloor;
    Resource blas, tlas, rayMeshes[2];
    bool lastRays=false;
    bool lastDlss = false, lastQuality = false;
    ComPtr<ID3D12DescriptorHeap> rtv, dsv, srv;
    Resource colors[2], multisample, depth, textures[4], probe, readback[4], shadow, piers;
    XMFLOAT4X4 lastVP{};
    bool history = false;
    UINT accumulated = 0, phase = 0, writeIndex = 0;
    Resource temporalHistory[2];
    ComPtr<ID3D12PipelineState> temporalPass;
    D3D12_CPU_DESCRIPTOR_HANDLE colorHandle(UINT index) {
        auto h = rtv->GetCPUDescriptorHandleForHeapStart();
        h.ptr += index * device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_RTV);
        return h;
    }
    ComPtr<ID3D12RootSignature> root;
    ComPtr<ID3D12PipelineState> car, hall, studio, resolve, filter, silhouette, downsample;
    ComPtr<ID3D12PipelineState> shadowPass, lenses, saveCabin, glazing, reflectedGlazing;
    ComPtr<ID3D12PipelineState> occlusionPass[2];
    Resource occlusion[2];
    struct FloorMap {
        Resource texture;
        UINT width, height, rtvBase, srvBase;
    };
    FloorMap mirror{{},W,H,floorRT,floorSRV+2};
    FloorMap contact{{},512,512,floorRT+floorLevels,floorSRV+2+floorLevels};
    ComPtr<ID3D12CommandAllocator> allocator;
    ComPtr<ID3D12GraphicsCommandList> list;
    ComPtr<ID3D12Fence> fence;
    UINT64 serial = 0;
    struct Mesh {
        Resource data;
        UINT vertices, indices, covers=0, panes=0, decals=0;
        UINT opaque() const { return indices-covers-panes-decals; }
    } vehicle, room;
    static constexpr UINT stride = 13 * sizeof(float);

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

    void load(Mesh& mesh, const char* path) {
        std::ifstream input;
        input.exceptions(std::ios::failbit | std::ios::badbit);
        input.open(path, std::ios::binary);
        UINT header[3];
        input.read(reinterpret_cast<char*>(header), sizeof(header));
        mesh.vertices = header[1];
        mesh.indices = header[2];
        const bool carMesh = &mesh==&vehicle;
        if (carMesh) {
            input.read(reinterpret_cast<char*>(&mesh.covers),sizeof(UINT));
            input.read(reinterpret_cast<char*>(&mesh.panes),sizeof(UINT));
        }
        const bool mapped=carMesh && currentCar!=0;
        mesh.decals=0;
        if (mapped) input.read(reinterpret_cast<char*>(&mesh.decals),sizeof(UINT));
        if (header[0] != (carMesh ? (mapped ? 0x354d5653u : 0x344d5653u) : 0x324d5653u) ||
            mesh.covers>mesh.indices || mesh.panes>mesh.indices-mesh.covers ||
            mesh.decals%3 || mesh.decals>mesh.indices-mesh.covers-mesh.panes ||
            mesh.covers%3 || mesh.panes%3 || (carMesh && !mesh.panes) ||
            !mesh.vertices || !mesh.indices || mesh.vertices > 5000000 ||
            mesh.indices > 15000000 || mesh.indices % 3) throw std::runtime_error("Invalid mesh header");
        UINT bytes = mesh.vertices * stride + mesh.indices * 4;
        mesh.data = buffer(bytes, D3D12_HEAP_TYPE_UPLOAD, D3D12_RESOURCE_STATE_GENERIC_READ);
        void* data;
        D3D12_RANGE empty{};
        check(mesh.data->Map(0, &empty, &data));
        input.read(static_cast<char*>(data), bytes);
        mesh.data->Unmap(0, nullptr);
        if (!carMesh) return;
        const UINT count=mesh.vertices+1;
        vehicleData=buffer(count*sizeof(XMFLOAT4),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        check(vehicleData->Map(0,&empty,&data));
        if (mapped) input.read(static_cast<char*>(data),count*sizeof(XMFLOAT4));
        else {
            std::memset(data,0,count*sizeof(XMFLOAT4));
            *static_cast<XMFLOAT4*>(data)={.865f,1.262f,1.457f,.65f};
        }
        vehicleData->Unmap(0,nullptr);
        D3D12_SHADER_RESOURCE_VIEW_DESC view{};
        view.Shader4ComponentMapping=D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        view.ViewDimension=D3D12_SRV_DIMENSION_BUFFER;
        view.Buffer.NumElements=count;
        view.Buffer.StructureByteStride=sizeof(XMFLOAT4);
        auto handle=srv->GetCPUDescriptorHandleForHeapStart();
        auto step=device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        handle.ptr+=vehicleSRV*step;
        if (mapped) {
            std::string file=std::string(carIds[currentCar])+"-atlas.bin";
            loadTexture(vehicleSRV,file.c_str(),4096,4096,5);
        } else {
            atlas.Reset();
            device->CreateShaderResourceView(textures[1].Get(),nullptr,handle);
        }
        handle.ptr+=step;
        device->CreateShaderResourceView(vehicleData.Get(),&view,handle);
    }

    void submit(bool present) {
        check(list->Close());
        ID3D12CommandList* commands[] = {list.Get()};
        queue->ExecuteCommandLists(1,commands);
        if (present) check(swap->Present(1,0));
        // Wait before reusing the allocator or releasing upload memory.
        check(queue->Signal(fence.Get(),++serial));
        check(fence->SetEventOnCompletion(serial,nullptr));
        if (fence->GetCompletedValue()==UINT64_MAX) check(device->GetDeviceRemovedReason());
    }

    void loadTexture(UINT slot, const char* path, UINT width, UINT height, UINT16 levels=1) {
        auto& texture = slot==vehicleSRV ? atlas : slot==shadowSRV+1 ? piers : textures[slot-2];
        const bool hdr = slot==2;
        D3D12_RESOURCE_DESC desc{};
        desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        desc.Width = width;
        desc.Height = height;
        desc.MipLevels = levels;
        desc.DepthOrArraySize = 1;
        const bool srgb = slot==3 || slot==4 || slot==vehicleSRV;
        desc.Format = hdr ? outputs[1] : srgb ? DXGI_FORMAT_R8G8B8A8_UNORM_SRGB : DXGI_FORMAT_R8G8B8A8_UNORM;
        desc.SampleDesc.Count = 1;
        texture = resource(D3D12_HEAP_TYPE_DEFAULT, desc, D3D12_RESOURCE_STATE_COPY_DEST);
        D3D12_PLACED_SUBRESOURCE_FOOTPRINT layouts[6];
        UINT64 bytes;
        device->GetCopyableFootprints(&desc,0,levels,0,layouts,nullptr,nullptr,&bytes);
        auto upload = buffer(UINT(bytes),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        std::ifstream input;
        input.exceptions(std::ios::failbit | std::ios::badbit);
        input.open(path,std::ios::binary);
        void* data;
        D3D12_RANGE empty{};
        check(upload->Map(0,&empty,&data));
        for (UINT i=0; i<levels; ++i) {
            const auto& layout = layouts[i];
            auto row = static_cast<char*>(data) + layout.Offset;
            const auto& f = layout.Footprint;
            for (UINT y=0; y<f.Height; ++y)
                input.read(row + y*f.RowPitch, f.Width*(hdr ? 8 : 4));
        }
        upload->Unmap(0,nullptr);
        check(allocator->Reset());
        check(list->Reset(allocator.Get(),nullptr));
        for (UINT i=0; i<levels; ++i) {
            D3D12_TEXTURE_COPY_LOCATION src{}, dst{};
            src.pResource = upload.Get();
            src.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
            src.PlacedFootprint = layouts[i];
            dst.pResource = texture.Get();
            dst.Type = D3D12_TEXTURE_COPY_TYPE_SUBRESOURCE_INDEX;
            dst.SubresourceIndex = i;
            list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
        }
        D3D12_RESOURCE_BARRIER barrier{};
        barrier.Transition = {texture.Get(),D3D12_RESOURCE_BARRIER_ALL_SUBRESOURCES,
            D3D12_RESOURCE_STATE_COPY_DEST,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE};
        list->ResourceBarrier(1,&barrier);
        submit(false);
        auto handle = srv->GetCPUDescriptorHandleForHeapStart();
        handle.ptr += slot*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        device->CreateShaderResourceView(texture.Get(),nullptr,handle);
    }

    void pipelines() {
        D3D12_DESCRIPTOR_RANGE range{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,2,0,0,0};
        D3D12_DESCRIPTOR_RANGE sky{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,4,2,0,0};
        D3D12_DESCRIPTOR_RANGE cube{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,1,6,0,0};
        D3D12_DESCRIPTOR_RANGE floorInputs{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,2,7,0,0};
        D3D12_DESCRIPTOR_RANGE source{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,1,9,0,0};
        D3D12_DESCRIPTOR_RANGE shadowMap{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,2,10,0,0};
        D3D12_DESCRIPTOR_RANGE guidesRange{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,3,12,0,0};
        D3D12_DESCRIPTOR_RANGE geometry{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,4,17,0,0};
        D3D12_DESCRIPTOR_RANGE carInputs{D3D12_DESCRIPTOR_RANGE_TYPE_SRV,2,21,0,0};
        D3D12_ROOT_PARAMETER params[12]{};
        params[0].ParameterType = D3D12_ROOT_PARAMETER_TYPE_32BIT_CONSTANTS;
        params[0].Constants.Num32BitValues = sizeof(Camera)/4;
        params[1].ParameterType = D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        params[1].DescriptorTable = {1,&range};
        params[1].ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;
        params[2] = params[1];
        params[2].DescriptorTable = {1,&sky};
        params[3] = params[1];
        params[3].DescriptorTable = {1,&cube};
        params[4] = params[1];
        params[4].DescriptorTable = {1,&floorInputs};
        params[5] = params[1];
        params[5].DescriptorTable = {1,&source};
        params[6] = params[1];
        params[6].DescriptorTable = {1,&shadowMap};
        params[7] = params[1];
        params[7].DescriptorTable = {1,&guidesRange};
        params[8].ParameterType = D3D12_ROOT_PARAMETER_TYPE_SRV;
        params[8].Descriptor.ShaderRegister = 15;
        params[8].ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;
        params[9]=params[8];
        params[9].Descriptor.ShaderRegister=16;
        params[10]=params[1];
        params[10].DescriptorTable={1,&geometry};
        params[11].ParameterType=D3D12_ROOT_PARAMETER_TYPE_DESCRIPTOR_TABLE;
        params[11].DescriptorTable={1,&carInputs};
        D3D12_STATIC_SAMPLER_DESC sampler{};
        sampler.Filter = D3D12_FILTER_MIN_MAG_MIP_LINEAR;
        sampler.AddressU = D3D12_TEXTURE_ADDRESS_MODE_WRAP;
        sampler.AddressV = sampler.AddressW = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
        sampler.ComparisonFunc = D3D12_COMPARISON_FUNC_ALWAYS;
        sampler.MaxLOD = D3D12_FLOAT32_MAX;
        sampler.ShaderVisibility = D3D12_SHADER_VISIBILITY_PIXEL;
        D3D12_ROOT_SIGNATURE_DESC desc{};
        D3D12_STATIC_SAMPLER_DESC samplers[] = {sampler,sampler,sampler,sampler};
        samplers[1].ShaderRegister = 1;
        samplers[1].AddressV = D3D12_TEXTURE_ADDRESS_MODE_WRAP;
        samplers[1].Filter = D3D12_FILTER_ANISOTROPIC;
        samplers[1].MaxAnisotropy = 8;
        samplers[2].ShaderRegister = 2;
        samplers[2].AddressU = D3D12_TEXTURE_ADDRESS_MODE_CLAMP;
        samplers[3] = samplers[2];
        samplers[3].ShaderRegister = 3;
        samplers[3].Filter = D3D12_FILTER_COMPARISON_MIN_MAG_LINEAR_MIP_POINT;
        samplers[3].ComparisonFunc = D3D12_COMPARISON_FUNC_LESS_EQUAL;
        desc.NumStaticSamplers = 4;
        desc.pStaticSamplers = samplers;
        desc.Flags = D3D12_ROOT_SIGNATURE_FLAG_ALLOW_INPUT_ASSEMBLER_INPUT_LAYOUT;
        desc.NumParameters = UINT(std::size(params));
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
        auto make = [&](const char* vertex, const char* pixel, ID3D12PipelineState** state, ID3D12PipelineState** dxr=nullptr) {
            auto vs = shader(vertex, "vs_5_0"), ps = shader(pixel, "ps_5_0");
            p.VS = {vs->GetBufferPointer(), vs->GetBufferSize()};
            p.PS = {ps->GetBufferPointer(), ps->GetBufferSize()};
            check(device->CreateGraphicsPipelineState(&p, IID_PPV_ARGS(state)));
            if (dxr && rayAvailable) {
                auto file=std::filesystem::path(pixel).replace_extension(".dxil");
                ComPtr<ID3DBlob> code,vertexCode;
                auto vertexFile=std::filesystem::path(vertex).replace_extension(".dxil");
                auto variant=p;
                HRESULT hr=D3DReadFileToBlob(file.c_str(),&code);
                if (SUCCEEDED(hr)) hr=D3DReadFileToBlob(vertexFile.c_str(),&vertexCode);
                if (SUCCEEDED(hr)) {
                    variant.VS={vertexCode->GetBufferPointer(),vertexCode->GetBufferSize()};
                    variant.PS={code->GetBufferPointer(),code->GetBufferSize()};
                    hr=device->CreateGraphicsPipelineState(&variant,IID_PPV_ARGS(dxr));
                }
                if (FAILED(hr)) {
                    std::fprintf(stderr,"DXR unavailable for %s (0x%08lX)\n",pixel,hr);
                    rayAvailable=false;
                }
            }
        };
        p.DepthStencilState.DepthEnable = TRUE;
        p.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ALL;
        p.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_ALWAYS;
        make("studioVS", "studioPS", &studio,&rayFloor);
        const D3D12_INPUT_ELEMENT_DESC layout[] = {
            {"POSITION", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 0, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"NORMAL", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 12, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"COLOR", 0, DXGI_FORMAT_R32G32B32_FLOAT, 0, 24, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0},
            {"TEXCOORD", 0, DXGI_FORMAT_R32G32B32A32_FLOAT, 0, 36, D3D12_INPUT_CLASSIFICATION_PER_VERTEX_DATA, 0}
        };
        p.InputLayout = {layout, 4};
        p.DepthStencilState.DepthFunc = D3D12_COMPARISON_FUNC_LESS;
        make("vehicleVS", "carPS", &car,&rayCar);
        make("carVS", "hallPS", &hall);
        auto& blend = p.BlendState.RenderTarget[0];
        blend.BlendEnable = TRUE;
        blend.SrcBlend = D3D12_BLEND_SRC_ALPHA;
        blend.DestBlend = D3D12_BLEND_INV_SRC_ALPHA;
        blend.SrcBlendAlpha = D3D12_BLEND_ZERO;
        // Preserve the fraction of uncovered opaque light for the AO composite.
        blend.DestBlendAlpha = D3D12_BLEND_INV_SRC_ALPHA;
        blend.BlendOp = blend.BlendOpAlpha = D3D12_BLEND_OP_ADD;
        p.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ZERO;
        make("carVS","lensPS",&lenses);
        blend.SrcBlend = D3D12_BLEND_ONE;
        make("vehicleVS","windowPS",&glazing,&rayWindow);
        make("carVS","mirrorWindowPS",&reflectedGlazing);
        blend.BlendEnable = FALSE;
        auto depthOnly = p;
        auto shadowVS = shader("shadowVS","vs_5_0");
        depthOnly.VS = {shadowVS->GetBufferPointer(),shadowVS->GetBufferSize()};
        depthOnly.PS = {};
        depthOnly.DepthStencilState.DepthWriteMask = D3D12_DEPTH_WRITE_MASK_ALL;
        depthOnly.NumRenderTargets = 0;
        depthOnly.RTVFormats[0] = DXGI_FORMAT_UNKNOWN;
        depthOnly.SampleDesc.Count = 1;
        depthOnly.InputLayout.NumElements = 1;
        check(device->CreateGraphicsPipelineState(&depthOnly,IID_PPV_ARGS(&shadowPass)));
        p.DepthStencilState = {};
        p.DSVFormat = DXGI_FORMAT_UNKNOWN;
        p.SampleDesc.Count = 1;
        p.InputLayout.NumElements = 1;
        // Union the two projected silhouettes independently in R and G.
        blend.BlendEnable = TRUE;
        blend.SrcBlend = blend.DestBlend = D3D12_BLEND_ONE;
        blend.SrcBlendAlpha = blend.DestBlendAlpha = D3D12_BLEND_ONE;
        blend.BlendOp = blend.BlendOpAlpha = D3D12_BLEND_OP_MAX;
        make("contactVS","contactPS",&silhouette);
        blend.BlendEnable = FALSE;
        p.InputLayout = {};
        make("studioVS","downsamplePS",&downsample);
        make("studioVS","behindPS",&saveCabin);
        make("studioVS","filterPS",&filter);
        p.RTVFormats[0] = DXGI_FORMAT_R16G16_FLOAT;
        make("studioVS","gtaoPS",&occlusionPass[0]);
        make("studioVS","smoothPS",&occlusionPass[1]);
        p.NumRenderTargets = 4;
        std::copy_n(outputs, 4, p.RTVFormats);
        p.RTVFormats[0]=outputs[1]; // Keep graded RGB linear until the final filter.
        make("studioVS", "resolvePS", &resolve);
        p.NumRenderTargets = 2;
        p.RTVFormats[2] = p.RTVFormats[3] = DXGI_FORMAT_UNKNOWN;
        make("studioVS","temporalPS",&temporalPass);
        p.NumRenderTargets = 1;
        p.RTVFormats[1] = DXGI_FORMAT_UNKNOWN;
        make("studioVS","displayPS",&displayPass);
        p.RTVFormats[0]=format;
        make("studioVS","finishPS",&finishPass);
        blend.BlendEnable = TRUE;
        blend.BlendOp = blend.BlendOpAlpha = D3D12_BLEND_OP_ADD;
        blend.SrcBlend = blend.SrcBlendAlpha = D3D12_BLEND_ONE;
        blend.DestBlend = blend.DestBlendAlpha = D3D12_BLEND_INV_SRC_ALPHA;
        make("studioVS","statusPS",&statusPass);
    }

    explicit Studio(HWND window, bool captureDisplay=false) {
        ComPtr<IDXGIFactory6> factory;
        device = createDevice(factory);
        if (dlssEnabled) {
            try {
                dlss=createDlss(device.Get(),W,H);
            } catch (const std::exception& e) {
                std::fprintf(stderr,"Streamline setup: %s\n",e.what());
            }
            if (!dlss) {
                std::puts("Streamline unavailable, using native TAA");
                dlssEnabled=false;
            }
        }
        D3D12_COMMAND_QUEUE_DESC q{};
        check(device->CreateCommandQueue(&q, IID_PPV_ARGS(&queue)));
        check(device->CreateCommandAllocator(q.Type, IID_PPV_ARGS(&allocator)));
        check(device->CreateCommandList(0, q.Type, allocator.Get(), nullptr, IID_PPV_ARGS(&list)));
        check(list->Close());
        check(device->CreateFence(0, D3D12_FENCE_FLAG_NONE, IID_PPV_ARGS(&fence)));
        D3D12_DESCRIPTOR_HEAP_DESC heap{};
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_RTV;
        heap.NumDescriptors = gradeRT+1;
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&rtv)));
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_DSV;
        heap.NumDescriptors = 3;
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&dsv)));
        heap.Type = D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV;
        heap.Flags = D3D12_DESCRIPTOR_HEAP_FLAG_SHADER_VISIBLE;
        heap.NumDescriptors = vehicleSRV+2;
        check(device->CreateDescriptorHeap(&heap, IID_PPV_ARGS(&srv)));
        auto image=allocateTargets();
        initOutput(window,factory.Get(),captureDisplay,image);
        load(room,"hall.bin");
        loadTexture(2,"alps.bin",1024,512,6);
        loadTexture(3,"landscape.bin",8192,3072);
        loadTexture(4,"concrete.bin",1024,1024);
        loadTexture(5,"floor.bin",1024,1024,6);
        loadTexture(shadowSRV+1,"piers.bin",1536,1536);
        currentCar=selectedCar;
        load(vehicle,(std::string(carIds[currentCar])+".bin").c_str());
#ifdef SHOWROOM_DXR
        D3D12_FEATURE_DATA_D3D12_OPTIONS5 options{};
        D3D12_FEATURE_DATA_SHADER_MODEL model{D3D_SHADER_MODEL_6_5};
        rayAvailable=SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_D3D12_OPTIONS5,&options,sizeof(options))) &&
            options.RaytracingTier>=D3D12_RAYTRACING_TIER_1_1 &&
            SUCCEEDED(device->CheckFeatureSupport(D3D12_FEATURE_SHADER_MODEL,&model,sizeof(model))) &&
            model.HighestShaderModel>=D3D_SHADER_MODEL_6_5;
#endif
        pipelines();
        if (rayEnabled && !rayAvailable) std::puts("DXR unavailable, using raster reflections");
        captureHall();
        initFloor();
        captureShadow();
    }

    D3D12_RESOURCE_DESC allocateTargets() {
        const auto descriptorSize=device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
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
        input.ptr += descriptorSize;
        sample.Format = DXGI_FORMAT_R32_FLOAT;
        device->CreateShaderResourceView(depth.Get(), &sample, input);
        image.SampleDesc.Count = 1;
        auto guide = srv->GetCPUDescriptorHandleForHeapStart();
        guide.ptr += guideSRV*descriptorSize;
        for (UINT j=0; j<3; ++j) {
            image.Format = outputs[j+1];
            guides[j] = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_COMMON);
            device->CreateRenderTargetView(guides[j].Get(), nullptr, colorHandle(j+1));
            device->CreateShaderResourceView(guides[j].Get(),nullptr,guide);
            guide.ptr += descriptorSize;
        }
        image.Format = outputs[1];
        for (UINT j=0; j<2; ++j) {
            temporalHistory[j] = resource(D3D12_HEAP_TYPE_DEFAULT,image,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            device->CreateRenderTargetView(temporalHistory[j].Get(),nullptr,colorHandle(historyRT+j));
            device->CreateShaderResourceView(temporalHistory[j].Get(),nullptr,guide);
            guide.ptr += descriptorSize;
        }
        if (dlss) {
            auto output=image;
            output.Flags=D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
            dlssOutput=resource(D3D12_HEAP_TYPE_DEFAULT,output,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            device->CreateShaderResourceView(dlssOutput.Get(),nullptr,guide);
        }
        graded=resource(D3D12_HEAP_TYPE_DEFAULT,image,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        device->CreateRenderTargetView(graded.Get(),nullptr,colorHandle(gradeRT));
        guide.ptr+=descriptorSize;
        device->CreateShaderResourceView(graded.Get(),nullptr,guide);
        auto behind = srv->GetCPUDescriptorHandleForHeapStart();
        behind.ptr += (shadowSRV+2)*descriptorSize;
        device->CreateShaderResourceView(guides[0].Get(),nullptr,behind);
        auto half = image;
        half.Width = W/2;
        half.Height = H/2;
        half.Format = DXGI_FORMAT_R16G16_FLOAT;
        for (UINT pass=0; pass<2; ++pass) {
            occlusion[pass] = resource(D3D12_HEAP_TYPE_DEFAULT,half,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            device->CreateRenderTargetView(occlusion[pass].Get(),nullptr,colorHandle(aoRT+pass));
            auto inputAO = srv->GetCPUDescriptorHandleForHeapStart();
            inputAO.ptr += (aoSRV+pass)*descriptorSize;
            device->CreateShaderResourceView(occlusion[pass].Get(),nullptr,inputAO);
        }
        image.Format=format;
        return image;
    }

    void initOutput(HWND window, IDXGIFactory6* factory, bool captureDisplay, D3D12_RESOURCE_DESC image) {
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
            if (dlss) {
                void* proxy=chain.Get();
                if (!dlss->upgrade(&proxy)) {
                    dlss.reset();
                    dlssEnabled=false;
                } else {
                    chain.Detach();
                    chain.Attach(static_cast<IDXGISwapChain1*>(proxy));
                }
            }
            check(chain.As(&swap));
            bindOutput(captureDisplay);
        } else {
            colors[0] = resource(D3D12_HEAP_TYPE_DEFAULT, image, D3D12_RESOURCE_STATE_COMMON);
            device->CreateRenderTargetView(colors[0].Get(),nullptr,colorHandle(4));
            for (UINT j=0; j<4; ++j)
                readback[j] = buffer(W*H*pixelBytes[j], D3D12_HEAP_TYPE_READBACK, D3D12_RESOURCE_STATE_COPY_DEST);
        }
    }

    void bindOutput(bool captureDisplay) {
        if (captureDisplay)
            readback[0]=buffer(W*H*pixelBytes[0],D3D12_HEAP_TYPE_READBACK,D3D12_RESOURCE_STATE_COPY_DEST);
        for (UINT j=0;j<2;++j) {
            check(swap->GetBuffer(j,IID_PPV_ARGS(&colors[j])));
            device->CreateRenderTargetView(colors[j].Get(), nullptr, colorHandle(4+j));
        }
    }

    void resize(Resolution size) {
        if (W==size.width && H==size.height) return;
        // submit() waits for the frame fence. Retire NGX before replacing
        // tagged resources, then discard all references to the back buffers.
        if (dlss && !dlss->resize(size.width,size.height))
            throw std::runtime_error("Failed to retire the Streamline viewport");
        qualityAvailable=dlssAvailable && dlss->qualityWidth && dlss->qualityHeight;
        if (!qualityAvailable) qualityEnabled=false;
        for (auto& color : colors) color.Reset();
        check(swap->ResizeBuffers(2,size.width,size.height,format,0));
        W=size.width;
        H=size.height;
        bindOutput(readback[0]!=nullptr);
        allocateTargets();
        mirror.width=W;
        mirror.height=H;
        initFloor(true);
        history=lastQuality=lastDlss=false;
        accumulated=phase=writeIndex=0;
        statusBuffer.Reset();
        statusDirty=true;
    }

    void bindScene(const Camera& camera) {
        list->SetGraphicsRoot32BitConstants(0,sizeof(Camera)/4,&camera,0);
        list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        ID3D12DescriptorHeap* heaps[] = {srv.Get()};
        list->SetDescriptorHeaps(1,heaps);
        auto sky = srv->GetGPUDescriptorHandleForHeapStart();
        sky.ptr += 2*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        list->SetGraphicsRootDescriptorTable(2,sky);
    }

    void drawMesh(const Mesh& mesh, UINT instances=1) {
        auto address = mesh.data->GetGPUVirtualAddress();
        D3D12_VERTEX_BUFFER_VIEW vb{address,mesh.vertices*stride,stride};
        D3D12_INDEX_BUFFER_VIEW ib{address+mesh.vertices*stride,mesh.indices*4,DXGI_FORMAT_R32_UINT};
        list->IASetVertexBuffers(0,1,&vb);
        list->IASetIndexBuffer(&ib);
        list->DrawIndexedInstanced(mesh.opaque(),instances,0,0,0);
    }

    // The room is static. Render it once before drawing the car, then look up
    // the reflected ray for each surface point as the viewer moves.
    void captureHall() {
        constexpr UINT size = 1024;
        D3D12_RESOURCE_DESC desc{};
        desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        desc.Width = desc.Height = size;
        desc.DepthOrArraySize = 6;
        desc.MipLevels = probeLevels;
        desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
        desc.SampleDesc.Count = 1;
        desc.Format = outputs[1];
        probe = resource(D3D12_HEAP_TYPE_DEFAULT,desc,D3D12_RESOURCE_STATE_RESOLVE_DEST);
        desc.DepthOrArraySize = 1;
        desc.MipLevels = 1;
        desc.SampleDesc.Count = 4;
        desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
        auto face = resource(D3D12_HEAP_TYPE_DEFAULT,desc,D3D12_RESOURCE_STATE_RENDER_TARGET);
        auto color = colorHandle(6);
        device->CreateRenderTargetView(face.Get(),nullptr,color);
        desc.Format = DXGI_FORMAT_D32_FLOAT;
        desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL;
        auto faceDepth = resource(D3D12_HEAP_TYPE_DEFAULT,desc,D3D12_RESOURCE_STATE_DEPTH_WRITE);
        auto z = dsv->GetCPUDescriptorHandleForHeapStart();
        z.ptr += device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_DSV);
        device->CreateDepthStencilView(faceDepth.Get(),nullptr,z);
        check(allocator->Reset());
        check(list->Reset(allocator.Get(),hall.Get()));
        list->SetGraphicsRootSignature(root.Get());
        D3D12_VIEWPORT viewport{0,0,float(size),float(size),0,1};
        D3D12_RECT rect{0,0,size,size};
        list->RSSetViewports(1,&viewport);
        list->RSSetScissorRects(1,&rect);
        Camera camera{};
        camera.eye = {0,1,0};
        camera.lens.w = 1; // Capture HDR illumination instead of the display panorama.
        const XMFLOAT3 axes[] = {{1,0,0},{-1,0,0},{0,1,0},{0,-1,0},{0,0,1},{0,0,-1}};
        auto projection = XMMatrixPerspectiveFovLH(XM_PIDIV2,1,.05f,100);
        D3D12_RESOURCE_BARRIER barrier{};
        for (UINT i=0; i<6; ++i) {
            auto up = XMLoadFloat3(&axes[i==2 ? 5 : i==3 ? 4 : 2]);
            auto view = XMMatrixLookToLH(XMLoadFloat3(&camera.eye),XMLoadFloat3(&axes[i]),up);
            XMStoreFloat4x4(&camera.vp,view*projection);
            bindScene(camera);
            list->OMSetRenderTargets(1,&color,FALSE,&z);
            const float ground[] = {.13f,.145f,.16f,1};
            list->ClearRenderTargetView(color,ground,0,nullptr);
            list->ClearDepthStencilView(z,D3D12_CLEAR_FLAG_DEPTH,1,0,0,nullptr);
            drawMesh(room);
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
            barrier.Transition = {face.Get(),0,D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_RESOLVE_SOURCE};
            list->ResourceBarrier(1,&barrier);
            list->ResolveSubresource(probe.Get(),i*probeLevels,face.Get(),0,outputs[1]);
            std::swap(barrier.Transition.StateBefore,barrier.Transition.StateAfter);
            list->ResourceBarrier(1,&barrier);
        }
        // Restrict each SRV to the preceding mip so no pass samples its own output.
        D3D12_SHADER_RESOURCE_VIEW_DESC view{};
        view.Format = outputs[1];
        view.ViewDimension = D3D12_SRV_DIMENSION_TEXTURECUBE;
        view.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        view.TextureCube.MipLevels = 1;
        auto step = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        auto cpu = srv->GetCPUDescriptorHandleForHeapStart();
        auto gpu = srv->GetGPUDescriptorHandleForHeapStart();
        cpu.ptr += 6*step;
        gpu.ptr += 6*step;
        list->SetPipelineState(filter.Get());
        for (UINT level=0; level<probeLevels; ++level) {
            for (UINT i=0; i<6; ++i) {
                barrier.Transition = {probe.Get(),i*probeLevels+level,
                    level ? D3D12_RESOURCE_STATE_RENDER_TARGET : D3D12_RESOURCE_STATE_RESOLVE_DEST,
                    D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE};
                list->ResourceBarrier(1,&barrier);
            }
            if (level+1==probeLevels) break;
            view.TextureCube.MostDetailedMip = level;
            auto source = cpu;
            source.ptr += (level+1)*step;
            device->CreateShaderResourceView(probe.Get(),&view,source);
            gpu.ptr += step;
            list->SetGraphicsRootDescriptorTable(3,gpu);
            const UINT side = size>>(level+1);
            viewport.Width = viewport.Height = float(side);
            list->RSSetViewports(1,&viewport);
            camera.viewport = {float(side),float(side)};
            for (UINT i=0; i<6; ++i) {
                barrier.Transition = {probe.Get(),i*probeLevels+level+1,
                    D3D12_RESOURCE_STATE_RESOLVE_DEST,D3D12_RESOURCE_STATE_RENDER_TARGET};
                list->ResourceBarrier(1,&barrier);
                D3D12_RENDER_TARGET_VIEW_DESC target{};
                target.Format = outputs[1];
                target.ViewDimension = D3D12_RTV_DIMENSION_TEXTURE2DARRAY;
                target.Texture2DArray = {level+1,i,1,0};
                auto dest = colorHandle(7+6*level+i);
                device->CreateRenderTargetView(probe.Get(),&target,dest);
                list->OMSetRenderTargets(1,&dest,FALSE,nullptr);
                camera.mode = i;
                list->SetGraphicsRoot32BitConstants(0,sizeof(Camera)/4,&camera,0);
                list->DrawInstanced(3,1,0,0);
            }
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        }
        submit(false);
        view.TextureCube.MostDetailedMip = 0;
        view.TextureCube.MipLevels = probeLevels;
        device->CreateShaderResourceView(probe.Get(),&view,cpu);
    }

    D3D12_GPU_DESCRIPTOR_HANDLE srvHandle(UINT index) {
        auto handle = srv->GetGPUDescriptorHandleForHeapStart();
        handle.ptr += index*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        return handle;
    }

    void transition(ID3D12Resource* res, D3D12_RESOURCE_STATES from, D3D12_RESOURCE_STATES to, UINT level=0) {
        D3D12_RESOURCE_BARRIER barrier{};
        barrier.Transition = {res,level,from,to};
        list->ResourceBarrier(1,&barrier);
    }

    void setViewport(UINT width, UINT height) {
        D3D12_VIEWPORT viewport{0,0,float(width),float(height),0,1};
        D3D12_RECT rect{0,0,LONG(width),LONG(height)};
        list->RSSetViewports(1,&viewport);
        list->RSSetScissorRects(1,&rect);
    }

    void filterFloor(const FloorMap& map) {
        list->SetPipelineState(downsample.Get());
        for (UINT level=1; level<floorLevels; ++level) {
            transition(map.texture.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,
                       D3D12_RESOURCE_STATE_RENDER_TARGET,level);
            setViewport(map.width>>level,map.height>>level);
            auto dest = colorHandle(map.rtvBase+level);
            list->OMSetRenderTargets(1,&dest,FALSE,nullptr);
            list->SetGraphicsRootDescriptorTable(5,srvHandle(map.srvBase+level-1));
            list->DrawInstanced(3,1,0,0);
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
            transition(map.texture.Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,
                       D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,level);
        }
    }

    void initFloor(bool mirrorOnly=false) {
        auto step = device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        auto base = srv->GetCPUDescriptorHandleForHeapStart();
        for (auto* map : {&mirror,&contact}) {
            if (mirrorOnly && map==&contact) return;
            D3D12_RESOURCE_DESC desc{};
            desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
            desc.Width = map->width;
            desc.Height = map->height;
            desc.DepthOrArraySize = 1;
            desc.MipLevels = floorLevels;
            desc.SampleDesc.Count = 1;
            desc.Format = outputs[1];
            desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_RENDER_TARGET;
            map->texture = resource(D3D12_HEAP_TYPE_DEFAULT,desc,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            auto full = base;
            full.ptr += (floorSRV+(map==&contact))*step;
            device->CreateShaderResourceView(map->texture.Get(),nullptr,full);
            for (UINT level=0; level<floorLevels; ++level) {
                D3D12_RENDER_TARGET_VIEW_DESC target{};
                target.Format = outputs[1];
                target.ViewDimension = D3D12_RTV_DIMENSION_TEXTURE2D;
                target.Texture2D.MipSlice = level;
                device->CreateRenderTargetView(map->texture.Get(),&target,colorHandle(map->rtvBase+level));
                D3D12_SHADER_RESOURCE_VIEW_DESC view{};
                view.Format = outputs[1];
                view.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
                view.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
                view.Texture2D.MostDetailedMip = level;
                view.Texture2D.MipLevels = 1;
                auto source = base;
                source.ptr += (map->srvBase+level)*step;
                device->CreateShaderResourceView(map->texture.Get(),&view,source);
            }
        }

        captureContact();
    }

    void captureContact() {
        // The closed car is stationary. Its overhead silhouette is camera independent.
        check(allocator->Reset());
        check(list->Reset(allocator.Get(),silhouette.Get()));
        list->SetGraphicsRootSignature(root.Get());
        bindScene(Camera{});
        setViewport(contact.width,contact.height);
        transition(contact.texture.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
        auto dest = colorHandle(contact.rtvBase);
        const float clear[4]{};
        list->ClearRenderTargetView(dest,clear,0,nullptr);
        list->OMSetRenderTargets(1,&dest,FALSE,nullptr);
        drawMesh(vehicle,2);
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(contact.texture.Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        filterFloor(contact);
        submit(false);
    }

    // The car pose and daylight direction are fixed. Both the mirror and main
    // views can therefore share this single light-space depth capture.
    void captureShadow() {
        D3D12_RESOURCE_DESC desc{};
        desc.Dimension = D3D12_RESOURCE_DIMENSION_TEXTURE2D;
        desc.Width = desc.Height = shadowSize;
        desc.MipLevels = desc.DepthOrArraySize = 1;
        desc.Format = DXGI_FORMAT_R32_TYPELESS;
        desc.SampleDesc.Count = 1;
        desc.Flags = D3D12_RESOURCE_FLAG_ALLOW_DEPTH_STENCIL;
        shadow = resource(D3D12_HEAP_TYPE_DEFAULT,desc,D3D12_RESOURCE_STATE_DEPTH_WRITE);
        auto z = dsv->GetCPUDescriptorHandleForHeapStart();
        z.ptr += 2*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_DSV);
        D3D12_DEPTH_STENCIL_VIEW_DESC target{};
        target.Format = DXGI_FORMAT_D32_FLOAT;
        target.ViewDimension = D3D12_DSV_DIMENSION_TEXTURE2D;
        device->CreateDepthStencilView(shadow.Get(),&target,z);
        D3D12_SHADER_RESOURCE_VIEW_DESC view{};
        view.Format = DXGI_FORMAT_R32_FLOAT;
        view.ViewDimension = D3D12_SRV_DIMENSION_TEXTURE2D;
        view.Shader4ComponentMapping = D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
        view.Texture2D.MipLevels = 1;
        auto handle = srv->GetCPUDescriptorHandleForHeapStart();
        handle.ptr += shadowSRV*device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        device->CreateShaderResourceView(shadow.Get(),&view,handle);
        check(allocator->Reset());
        check(list->Reset(allocator.Get(),shadowPass.Get()));
        list->SetGraphicsRootSignature(root.Get());
        list->IASetPrimitiveTopology(D3D_PRIMITIVE_TOPOLOGY_TRIANGLELIST);
        setViewport(shadowSize,shadowSize);
        list->ClearDepthStencilView(z,D3D12_CLEAR_FLAG_DEPTH,1,0,0,nullptr);
        list->OMSetRenderTargets(0,nullptr,FALSE,&z);
        drawMesh(vehicle);
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(shadow.Get(),D3D12_RESOURCE_STATE_DEPTH_WRITE,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        submit(false);
    }

    // Static world-space geometry. Keep only the acceleration structures and
    // local vertex/index copies after the first frame with reflections enabled.
    void initRays() {
        ComPtr<ID3D12Device5> dxr;
        ComPtr<ID3D12GraphicsCommandList4> commands;
        check(device.As(&dxr));
        check(list.As(&commands));
        check(allocator->Reset());
        check(list->Reset(allocator.Get(),nullptr));
        D3D12_RAYTRACING_GEOMETRY_DESC geometry[2]{};
        auto handle=srv->GetCPUDescriptorHandleForHeapStart();
        UINT step=device->GetDescriptorHandleIncrementSize(D3D12_DESCRIPTOR_HEAP_TYPE_CBV_SRV_UAV);
        handle.ptr+=raySRV*step;
        for (UINT i=0;i<2;++i) {
            const Mesh& mesh=i ? vehicle : room;
            auto& local=rayMeshes[i];
            local=resource(D3D12_HEAP_TYPE_DEFAULT,mesh.data->GetDesc(),D3D12_RESOURCE_STATE_COPY_DEST);
            list->CopyBufferRegion(local.Get(),0,mesh.data.Get(),0,mesh.data->GetDesc().Width);
            transition(local.Get(),D3D12_RESOURCE_STATE_COPY_DEST,
                D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE|D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE);
            auto& g=geometry[i];
            g.Type=D3D12_RAYTRACING_GEOMETRY_TYPE_TRIANGLES;
            g.Flags=D3D12_RAYTRACING_GEOMETRY_FLAG_OPAQUE;
            auto& t=g.Triangles;
            t.VertexFormat=DXGI_FORMAT_R32G32B32_FLOAT;
            t.IndexFormat=DXGI_FORMAT_R32_UINT;
            t.VertexCount=mesh.vertices;
            t.IndexCount=mesh.opaque();
            t.VertexBuffer={local->GetGPUVirtualAddress(),stride};
            t.IndexBuffer=t.VertexBuffer.StartAddress+mesh.vertices*stride;
            D3D12_SHADER_RESOURCE_VIEW_DESC view{};
            view.Shader4ComponentMapping=D3D12_DEFAULT_SHADER_4_COMPONENT_MAPPING;
            view.ViewDimension=D3D12_SRV_DIMENSION_BUFFER;
            view.Buffer.NumElements=mesh.vertices;
            view.Buffer.StructureByteStride=stride;
            device->CreateShaderResourceView(local.Get(),&view,handle);
            handle.ptr+=step;
            view.Buffer.FirstElement=mesh.vertices*stride/4;
            view.Buffer.NumElements=mesh.opaque();
            view.Buffer.StructureByteStride=4;
            device->CreateShaderResourceView(local.Get(),&view,handle);
            handle.ptr+=step;
        }
        auto allocate=[&](UINT64 bytes,D3D12_RESOURCE_STATES state) {
            D3D12_RESOURCE_DESC desc{};
            desc.Dimension=D3D12_RESOURCE_DIMENSION_BUFFER;
            desc.Width=bytes;
            desc.Height=desc.SampleDesc.Count=1;
            desc.DepthOrArraySize=desc.MipLevels=1;
            desc.Layout=D3D12_TEXTURE_LAYOUT_ROW_MAJOR;
            desc.Flags=D3D12_RESOURCE_FLAG_ALLOW_UNORDERED_ACCESS;
            return resource(D3D12_HEAP_TYPE_DEFAULT,desc,state);
        };
        D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_INPUTS bottom{},top{};
        bottom.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_BOTTOM_LEVEL;
        bottom.Flags=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_BUILD_FLAG_PREFER_FAST_TRACE;
        bottom.NumDescs=2;
        bottom.pGeometryDescs=geometry;
        top.Type=D3D12_RAYTRACING_ACCELERATION_STRUCTURE_TYPE_TOP_LEVEL;
        top.NumDescs=1;
        D3D12_RAYTRACING_ACCELERATION_STRUCTURE_PREBUILD_INFO lower{},upper{};
        dxr->GetRaytracingAccelerationStructurePrebuildInfo(&bottom,&lower);
        dxr->GetRaytracingAccelerationStructurePrebuildInfo(&top,&upper);
        auto scratch=allocate(std::max(lower.ScratchDataSizeInBytes,upper.ScratchDataSizeInBytes),
                              D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
        blas=allocate(lower.ResultDataMaxSizeInBytes,D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE);
        tlas=allocate(upper.ResultDataMaxSizeInBytes,D3D12_RESOURCE_STATE_RAYTRACING_ACCELERATION_STRUCTURE);
        D3D12_RAYTRACING_INSTANCE_DESC instance{};
        instance.Transform[0][0]=instance.Transform[1][1]=instance.Transform[2][2]=1;
        instance.InstanceMask=255;
        instance.AccelerationStructure=blas->GetGPUVirtualAddress();
        auto upload=buffer(sizeof(instance),D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
        void* mapped;
        check(upload->Map(0,nullptr,&mapped));
        std::memcpy(mapped,&instance,sizeof(instance));
        upload->Unmap(0,nullptr);
        top.InstanceDescs=upload->GetGPUVirtualAddress();
        auto build=[&](auto inputs,Resource& result) {
            D3D12_BUILD_RAYTRACING_ACCELERATION_STRUCTURE_DESC desc{};
            desc.Inputs=inputs;
            desc.DestAccelerationStructureData=result->GetGPUVirtualAddress();
            desc.ScratchAccelerationStructureData=scratch->GetGPUVirtualAddress();
            commands->BuildRaytracingAccelerationStructure(&desc,0,nullptr);
            // Order both the AS dependency and reuse of the scratch buffer.
            D3D12_RESOURCE_BARRIER barrier{};
            barrier.Type=D3D12_RESOURCE_BARRIER_TYPE_UAV;
            commands->ResourceBarrier(1,&barrier);
        };
        build(bottom,blas);
        build(top,tlas);
        submit(false);
        std::puts("DXR 1.1 inline reflections ready");
    }

    void drawObjects(bool rays=false) {
        list->SetPipelineState(hall.Get());
        drawMesh(room);
        list->SetPipelineState(rays ? rayCar.Get() : car.Get());
        list->SetGraphicsRootDescriptorTable(6,srvHandle(shadowSRV));
        drawMesh(vehicle);
        if (vehicle.decals) list->DrawIndexedInstanced(vehicle.decals,1,vehicle.opaque(),0,0);
        list->SetPipelineState(lenses.Get());
        list->DrawIndexedInstanced(vehicle.covers,1,vehicle.opaque()+vehicle.decals,0,0);
    }

    void drawWindows(bool mirrored) {
        // The mirror only needs transmission and reflections. In the main
        // view reuse the HDR guide as scratch until the final resolve.
        if (!mirrored) {
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
            transition(multisample.Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            transition(depth.Get(),D3D12_RESOURCE_STATE_DEPTH_WRITE,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            transition(guides[0].Get(),D3D12_RESOURCE_STATE_COMMON,D3D12_RESOURCE_STATE_RENDER_TARGET);
            auto copy = colorHandle(1);
            list->OMSetRenderTargets(1,&copy,FALSE,nullptr);
            list->SetGraphicsRootDescriptorTable(1,srvHandle(0));
            list->SetPipelineState(saveCabin.Get());
            list->DrawInstanced(3,1,0,0);
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
            transition(guides[0].Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            transition(multisample.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
            transition(depth.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_DEPTH_WRITE);
            auto color = colorHandle(0), z = dsv->GetCPUDescriptorHandleForHeapStart();
            list->OMSetRenderTargets(1,&color,FALSE,&z);
            list->SetGraphicsRootDescriptorTable(5,srvHandle(shadowSRV+2));
        }
        list->SetPipelineState(mirrored ? reflectedGlazing.Get() : lastRays ? rayWindow.Get() : glazing.Get());
        list->DrawIndexedInstanced(vehicle.panes,1,vehicle.indices-vehicle.panes,0,0);
        if (!mirrored)
            transition(guides[0].Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_COMMON);
    }

    void drawOcclusion(UINT width, UINT height) {
        setViewport((width+1)/2,(height+1)/2);
        list->SetGraphicsRootDescriptorTable(1,srvHandle(0));
        for (UINT pass=0; pass<2; ++pass) {
            auto* target = occlusion[pass].Get();
            transition(target,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
            auto dest = colorHandle(aoRT+pass);
            list->OMSetRenderTargets(1,&dest,FALSE,nullptr);
            list->SetPipelineState(occlusionPass[pass].Get());
            list->DrawInstanced(3,1,0,0);
            list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
            transition(target,D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
            list->SetGraphicsRootDescriptorTable(5,srvHandle(aoSRV+pass));
        }
        setViewport(width,height);
    }

    void drawTemporal(D3D12_CPU_DESCRIPTOR_HANDLE display) {
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        for (auto& g : guides)
            transition(g.Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        auto* dst = temporalHistory[writeIndex].Get();
        transition(dst,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
        D3D12_CPU_DESCRIPTOR_HANDLE handles[] = {display,colorHandle(historyRT+writeIndex)};
        list->OMSetRenderTargets(2,handles,FALSE,nullptr);
        list->SetGraphicsRootDescriptorTable(5,srvHandle(historySRV+1-writeIndex));
        list->SetGraphicsRootDescriptorTable(7,srvHandle(guideSRV));
        list->SetPipelineState(temporalPass.Get());
        list->DrawInstanced(3,1,0,0);
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(dst,D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        for (auto& g : guides)
            transition(g.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
        writeIndex ^= 1;
    }

    bool drawDlss(D3D12_CPU_DESCRIPTOR_HANDLE display, const Camera& camera,
                  FXMMATRIX view, CXMMATRIX projection, float fov) {
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        constexpr auto read=D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
        constexpr auto rt=D3D12_RESOURCE_STATE_RENDER_TARGET;
        constexpr auto uav=D3D12_RESOURCE_STATE_UNORDERED_ACCESS;
        constexpr auto pixel=D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
        for (auto& g : guides) transition(g.Get(),rt,read);
        transition(dlssOutput.Get(),pixel,uav);
        DlssFrame frame{};
        frame.list=list.Get();
        frame.color=guides[0].Get();
        frame.depth=guides[1].Get();
        frame.motion=guides[2].Get();
        frame.output=dlssOutput.Get();
        XMStoreFloat4x4(&frame.view,view);
        XMStoreFloat4x4(&frame.projection,projection);
        frame.previous=camera.previous;
        frame.jitter=camera.jitter;
        frame.nearZ=camera.lens.x;
        frame.farZ=camera.lens.y;
        frame.fov=fov;
        frame.reset=!camera.accumulated;
        frame.quality=qualityEnabled;
        bool success=dlss->evaluate(frame);
        transition(dlssOutput.Get(),uav,pixel);
        for (auto& g : guides) transition(g.Get(),read,rt);
        // Manual integration leaves command list state owned by the feature.
        list->SetGraphicsRootSignature(root.Get());
        Camera outputCamera=camera;
        outputCamera.viewport={float(W),float(H)};
        bindScene(outputCamera);
        setViewport(W,H);
        if (!success) return false;
        list->OMSetRenderTargets(1,&display,FALSE,nullptr);
        list->SetPipelineState(displayPass.Get());
        list->SetGraphicsRootDescriptorTable(5,srvHandle(historySRV+2));
        list->DrawInstanced(3,1,0,0);
        return true;
    }

    void finishDisplay(D3D12_CPU_DESCRIPTOR_HANDLE display) {
        constexpr auto rt=D3D12_RESOURCE_STATE_RENDER_TARGET;
        constexpr auto read=D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE;
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(graded.Get(),rt,read);
        transition(guides[1].Get(),rt,read);
        list->OMSetRenderTargets(1,&display,FALSE,nullptr);
        list->SetGraphicsRootDescriptorTable(5,srvHandle(gradeSRV));
        list->SetGraphicsRootDescriptorTable(7,srvHandle(guideSRV));
        list->SetPipelineState(finishPass.Get());
        list->DrawInstanced(3,1,0,0);
        transition(guides[1].Get(),read,rt);
    }

    void drawStatus(D3D12_CPU_DESCRIPTOR_HANDLE display, const RenderStatus& status) {
        if (!statusBuffer || statusDirty) {
            auto pixels=status.pixels(panelScale);
            const UINT bytes=UINT(pixels.size()*sizeof(uint32_t));
            if (!statusBuffer)
                statusBuffer=buffer(bytes,D3D12_HEAP_TYPE_UPLOAD,D3D12_RESOURCE_STATE_GENERIC_READ);
            // submit waits on the frame fence before this buffer is reused.
            void* data;
            D3D12_RANGE empty{};
            check(statusBuffer->Map(0,&empty,&data));
            std::memcpy(data,pixels.data(),bytes);
            statusBuffer->Unmap(0,nullptr);
            statusDirty=false;
        }
        LONG m=RenderStatus::scaled(RenderStatus::margin,panelScale);
        D3D12_RECT bounds{m,m,m+RenderStatus::scaled(RenderStatus::width,panelScale),
                              m+RenderStatus::scaled(RenderStatus::height,panelScale)};
        list->RSSetScissorRects(1,&bounds);
        list->OMSetRenderTargets(1,&display,FALSE,nullptr);
        list->SetGraphicsRootShaderResourceView(8,statusBuffer->GetGPUVirtualAddress());
        list->SetPipelineState(statusPass.Get());
        list->DrawInstanced(3,1,0,0);
    }

    void selectVehicle() {
        // submit() fences each frame before replacing the descriptors.
        currentCar=selectedCar;
        tlas.Reset();
        blas.Reset();
        rayMeshes[0].Reset();
        rayMeshes[1].Reset();
        load(vehicle,(std::string(carIds[currentCar])+".bin").c_str());
        captureContact();
        captureShadow();
        history=false;
        statusDirty=true;
    }

    void draw(bool hero=false, bool cabin=false) {
        if (selectedCar!=currentCar) selectVehicle();
        const bool temporal = temporalEnabled && displayMode==1;
        const bool useDlss=temporal && dlssEnabled && dlss;
        const bool quality=useDlss && qualityEnabled;
        // Render into the top-left active rectangle of the full-size targets.
        const UINT width=quality ? dlss->qualityWidth : W;
        const UINT height=quality ? dlss->qualityHeight : H;
        const bool rays=rayEnabled && rayAvailable && displayMode==1;
        if (rays && !tlas) initRays();
        if (lastRays!=rays) history=false;
        lastRays=rays;
        bool failed=false;
        UINT i = swap ? swap->GetCurrentBackBufferIndex() : 0;
        check(allocator->Reset());
        check(list->Reset(allocator.Get(), studio.Get()));
        setViewport(width,height);
        auto color = rtv->GetCPUDescriptorHandleForHeapStart(), z = dsv->GetCPUDescriptorHandleForHeapStart();
        list->OMSetRenderTargets(1, &color, FALSE, &z);
        list->ClearDepthStencilView(z, D3D12_CLEAR_FLAG_DEPTH, 1, 0, 0, nullptr);
        Camera camera{};
        camera.aspect = float(W)/H;
        camera.eye = {radius*cosf(pitch)*sinf(yaw), .68f+radius*sinf(pitch), radius*cosf(pitch)*cosf(yaw)};
        if (hero) camera.eye = {4.65f,.89f,5.3f};
        if (cabin) camera.eye = {2.45f,1.12f,.48f};
        auto focus = hero ? XMVectorSet(0,.58f,.46f,1) : XMVectorSet(0,.68f,0,1);
        if (cabin) focus = XMVectorSet(0,.84f,.1f,1);
        auto view = XMMatrixLookAtRH(XMLoadFloat3(&camera.eye), focus, XMVectorSet(0,1,0,0));
        const float fov = XMConvertToRadians(cabin ? 18.f : hero ? 25.f : 27.f);
        camera.lens = {.05f,100.f,tanf(.5f*fov),hero ? -1.f : 0.f};
        auto projection = XMMatrixPerspectiveFovRH(fov,camera.aspect,camera.lens.x,camera.lens.y);
        XMStoreFloat4x4(&camera.vp, view*projection);
        list->SetGraphicsRootSignature(root.Get());
        camera.previous = history ? lastVP : camera.vp;
        camera.viewport = {float(width),float(height)};
        camera.renderScale = {float(width)/W,float(height)/H};
        camera.mode = displayMode;
        camera.moved = std::memcmp(&camera.vp,&camera.previous,sizeof(lastVP)) != 0;
        if (!history || !temporal || lastDlss!=useDlss || lastQuality!=quality) accumulated = phase = 0;
        // As in the web resolve, a single sample needs less edge enhancement.
        camera.sharpAmount=sharpenEnabled && displayMode==1 ?
            sharpness*.01f*(camera.moved || !accumulated ? .18f/.54f : 1.f) : 0.f;
        camera.accumulated = accumulated;
        camera.jitter = offsets[phase];
        bindScene(camera);
        list->SetGraphicsRootDescriptorTable(11,srvHandle(vehicleSRV));
        list->SetGraphicsRootDescriptorTable(3,srvHandle(6));

        // Reflect across y=0. Floor pixels then use the same screen coordinates
        // in both views. Reuse MSAA color and depth before the primary pass.
        Camera reflected = camera;
        reflected.eye.y = -camera.eye.y;
        XMStoreFloat4x4(&reflected.vp,XMMatrixScaling(1,-1,1)*view*projection);
        list->SetGraphicsRoot32BitConstants(0,sizeof(Camera)/4,&reflected,0);
        const float clear[4]{};
        list->ClearRenderTargetView(color,clear,0,nullptr);
        drawObjects();
        drawWindows(true);
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(multisample.Get(),D3D12_RESOURCE_STATE_RENDER_TARGET,D3D12_RESOURCE_STATE_RESOLVE_SOURCE);
        transition(mirror.texture.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RESOLVE_DEST);
        list->ResolveSubresource(mirror.texture.Get(),0,multisample.Get(),0,outputs[1]);
        transition(mirror.texture.Get(),D3D12_RESOURCE_STATE_RESOLVE_DEST,D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        transition(multisample.Get(),D3D12_RESOURCE_STATE_RESOLVE_SOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
        filterFloor(mirror);

        setViewport(width,height);
        list->OMSetRenderTargets(1,&color,FALSE,&z);
        list->ClearDepthStencilView(z,D3D12_CLEAR_FLAG_DEPTH,1,0,0,nullptr);
        if (rays) {
            list->SetGraphicsRootShaderResourceView(9,tlas->GetGPUVirtualAddress());
            list->SetGraphicsRootDescriptorTable(10,srvHandle(raySRV));
        }
        list->SetPipelineState(rays ? rayFloor.Get() : studio.Get());
        list->SetGraphicsRoot32BitConstants(0,sizeof(Camera)/4,&camera,0);
        list->SetGraphicsRootDescriptorTable(4,srvHandle(floorSRV));
        list->DrawInstanced(3,1,0,0);
        drawObjects(rays);
        drawWindows(false);

        // Resolve HDR and display independently. Resolve depth and motion together.
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(multisample.Get(), D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        transition(depth.Get(), D3D12_RESOURCE_STATE_DEPTH_WRITE, D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE);
        drawOcclusion(width,height);
        ID3D12Resource* targets[] = {colors[i].Get(),guides[0].Get(),guides[1].Get(),guides[2].Get()};
        const auto display=colorHandle(4+i);
        transition(graded.Get(),D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE,D3D12_RESOURCE_STATE_RENDER_TARGET);
        D3D12_CPU_DESCRIPTOR_HANDLE handles[] = {colorHandle(gradeRT),colorHandle(1),colorHandle(2),colorHandle(3)};
        for (auto* target : targets)
            transition(target, D3D12_RESOURCE_STATE_COMMON, D3D12_RESOURCE_STATE_RENDER_TARGET);
        list->OMSetRenderTargets(4,handles,FALSE,nullptr);
        list->SetGraphicsRootDescriptorTable(1,srv->GetGPUDescriptorHandleForHeapStart());
        list->SetPipelineState(resolve.Get());
        list->DrawInstanced(3,1,0,0);
        if (temporal) {
            if (useDlss) failed=!drawDlss(handles[0],camera,view,projection,fov);
            else drawTemporal(handles[0]);
            phase = (phase+1)%sampleCount;
            accumulated = camera.moved ? 1 : std::min(accumulated+1,sampleCount);
        }
        finishDisplay(display);
        if (swap && showStatus && !failed)
            drawStatus(display,{displayMode,width,height,W,H,temporal,useDlss,quality,
                                dlssAvailable,qualityAvailable,nvidiaFallback,sharpenEnabled,sharpness,currentCar,carCount});
        list->OMSetRenderTargets(0,nullptr,FALSE,nullptr);
        transition(multisample.Get(), D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_RENDER_TARGET);
        transition(depth.Get(), D3D12_RESOURCE_STATE_PIXEL_SHADER_RESOURCE, D3D12_RESOURCE_STATE_DEPTH_WRITE);
        for (UINT j=0; j<4; ++j) {
            auto* target = targets[j];
            if (swap && !readback[j]) {
                transition(target, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_COMMON);
                continue;
            }
            transition(target, D3D12_RESOURCE_STATE_RENDER_TARGET, D3D12_RESOURCE_STATE_COPY_SOURCE);
            D3D12_TEXTURE_COPY_LOCATION src{}, dst{};
            src.pResource = target;
            dst.pResource = readback[j].Get();
            dst.Type = D3D12_TEXTURE_COPY_TYPE_PLACED_FOOTPRINT;
            static_assert([] {
                for (auto size : sizes)
                    if (size.width*4 % D3D12_TEXTURE_DATA_PITCH_ALIGNMENT) return false;
                return true;
            }());
            dst.PlacedFootprint.Footprint = {outputs[j],W,H,1,W*pixelBytes[j]};
            list->CopyTextureRegion(&dst,0,0,0,&src,nullptr);
            transition(target, D3D12_RESOURCE_STATE_COPY_SOURCE, D3D12_RESOURCE_STATE_COMMON);
        }
        if (failed) {
            // Never present a partial rectangle or feed it to full-resolution TAA.
            submit(false);
            history=dlssEnabled=false;
            nvidiaFallback=statusDirty=true;
            dlssAvailable=qualityAvailable=false;
            std::puts("Streamline evaluation failed, retrying at native resolution with TAA");
            return draw(hero,cabin);
        }
        submit(swap.Get()!=nullptr);
        lastDlss=useDlss;
        lastQuality=quality;
        lastVP = camera.vp;
        history = true;
    }

    void capture(const std::string& name, bool colorOnly=false) {
        draw(name=="hero" || name=="ao" || name=="taaHero" || name=="taaCut" ||
             name=="dlaaHero" || name=="dlssHero" || name=="taaUnsharpened" ||
             name.rfind("resolution-",0)==0,name=="cabin");
        const char* suffix[] = {".rgba",".hdr16",".depth32",".motion16"};
        for (UINT j=0; j<(colorOnly ? 1u : 4u); ++j) {
            void* pixels;
            check(readback[j]->Map(0,nullptr,&pixels));
            std::ofstream out(name+suffix[j],std::ios::binary);
            out.write(static_cast<char*>(pixels),W*H*pixelBytes[j]);
            readback[j]->Unmap(0,nullptr);
            if (!out) throw std::runtime_error("Capture write failed");
        }
    }
};

enum class PanelHit { Vehicle, Outside, Background, Quality, Dlaa, Taa, Hide, Sharpness, Slider, Resolution };
void adjustSharpness(HWND h,int value) {
    sharpness=std::clamp(value,0,100);
    sharpenEnabled=statusDirty=true;
    InvalidateRect(h,nullptr,FALSE);
}
void dragSharpness(HWND h,int x) {
    const int span=RenderStatus::slider.w-1;
    adjustSharpness(h,((x-RenderStatus::margin-RenderStatus::slider.x)*100+span/2)/span);
}
UINT vehicleAt(int x,int y) {
    for (UINT i=0;i<carCount;++i)
        if (RenderStatus::cars[i].contains(x-RenderStatus::margin,y-RenderStatus::margin)) return i;
    return carCount;
}

PanelHit panelHit(int x,int y) {
    if (showStatus && vehicleAt(x,y)<carCount) return PanelHit::Vehicle;
    x-=RenderStatus::margin;
    y-=RenderStatus::margin;
    if (!showStatus || x<0 || y<0 || x>=RenderStatus::width || y>=RenderStatus::height)
        return PanelHit::Outside;
    if (qualityAvailable && RenderStatus::qualityButton.contains(x,y)) return PanelHit::Quality;
    if (dlssAvailable && RenderStatus::dlaaButton.contains(x,y)) return PanelHit::Dlaa;
    if (RenderStatus::taaButton.contains(x,y)) return PanelHit::Taa;
    if (RenderStatus::hideButton.contains(x,y)) return PanelHit::Hide;
    if (RenderStatus::resolutionButton.contains(x,y)) return PanelHit::Resolution;
    if (displayMode==1 && RenderStatus::sharpButton.contains(x,y)) return PanelHit::Sharpness;
    if (displayMode==1 && RenderStatus::slider.contains(x,y)) return PanelHit::Slider;
    return PanelHit::Background;
}

LRESULT CALLBACK windowProc(HWND h, UINT msg, WPARAM w, LPARAM l) {
    static POINT last{};
    static bool sliding=false;
    switch(msg) {
    case WM_SETCURSOR:
        if (LOWORD(l)==HTCLIENT) {
            POINT p{};
            GetCursorPos(&p);
            ScreenToClient(h,&p);
            auto hit=panelHit(p.x,p.y);
            if (hit!=PanelHit::Outside && hit!=PanelHit::Background) {
                SetCursor(LoadCursor(nullptr,IDC_HAND));
                return TRUE;
            }
        }
        break;
    case WM_LBUTTONDOWN: {
        auto hit=panelHit(GET_X_LPARAM(l),GET_Y_LPARAM(l));
        if (hit!=PanelHit::Outside) {
            if (hit==PanelHit::Background) return 0;
            if (hit==PanelHit::Vehicle) {
                SendMessageW(h,WM_KEYDOWN,VK_F1+vehicleAt(GET_X_LPARAM(l),GET_Y_LPARAM(l)),0);
                return 0;
            }
            if (hit==PanelHit::Resolution) {
                SendMessageW(h,WM_KEYDOWN,'R',0);
                return 0;
            }
            if (hit==PanelHit::Slider) {
                sliding=true;
                SetCapture(h);
                dragSharpness(h,GET_X_LPARAM(l));
                return 0;
            }
            if (hit==PanelHit::Sharpness) {
                SendMessageW(h,WM_KEYDOWN,'S',0);
                return 0;
            }
            if (hit==PanelHit::Hide) showStatus=false;
            else {
                displayMode=1;
                temporalEnabled=true;
                dlssEnabled=hit!=PanelHit::Taa;
                if (dlssEnabled) qualityEnabled=hit==PanelHit::Quality;
                statusDirty=true;
            }
            InvalidateRect(h,nullptr,FALSE);
            return 0;
        }
        last = {GET_X_LPARAM(l),GET_Y_LPARAM(l)};
        SetCapture(h);
        return 0;
    }
    case WM_LBUTTONUP:
        ReleaseCapture();
        return 0;
    case WM_CAPTURECHANGED:
        sliding=false;
        return 0;
    case WM_MOUSEMOVE:
        if (GetCapture()==h) {
            if (sliding) {
                dragSharpness(h,GET_X_LPARAM(l));
                return 0;
            }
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
        if (w>=VK_F1 && w<VK_F1+carCount) {
            selectedCar=UINT(w-VK_F1);
            InvalidateRect(h,nullptr,FALSE);
            return 0;
        }
        if (w=='X' && rayAvailable && !(l & (1<<30))) {
            rayEnabled=!rayEnabled;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w=='R' && !(l & (1<<30))) {
            requestedSize=(requestedSize+1)%sizeCount;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (displayMode==1) {
            if (w=='S' && !(l & (1<<30))) {
                sharpenEnabled=!sharpenEnabled;
                statusDirty=true;
                InvalidateRect(h,nullptr,FALSE);
            }
            if (w==VK_OEM_PLUS || w==VK_ADD) adjustSharpness(h,sharpness+5);
            if (w==VK_OEM_MINUS || w==VK_SUBTRACT) adjustSharpness(h,sharpness-5);
        }
        if (w=='H' && !(l & (1<<30))) {
            showStatus=!showStatus;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w=='Q' || w=='D' || w=='T' || (w>='1' && w<='5')) statusDirty=true;
        if (w=='Q' && qualityAvailable && !(l & (1<<30))) {
            qualityEnabled=!qualityEnabled;
            temporalEnabled=dlssEnabled=true;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w=='D' && dlssAvailable && !(l & (1<<30))) {
            dlssEnabled=!dlssEnabled;
            temporalEnabled=true;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w=='T' && !(l & (1<<30))) {
            temporalEnabled = !temporalEnabled;
            InvalidateRect(h,nullptr,FALSE);
        }
        if (w>='1' && w<='5') {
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

// The back buffer keeps its selected resolution even if the desktop
// cannot show it at 1:1. Preserve a 16:9 client and screen-sized controls.
void fitWindow(HWND h,Resolution size) {
    MONITORINFO monitor{};
    monitor.cbSize=sizeof(monitor);
    if (!GetMonitorInfoW(MonitorFromWindow(h,MONITOR_DEFAULTTONEAREST),&monitor))
        throw std::runtime_error("Cannot determine monitor work area");
    auto work=monitor.rcWork;
    RECT frame{};
    AdjustWindowRect(&frame,DWORD(GetWindowLongPtrW(h,GWL_STYLE)),FALSE);
    int borderX=frame.right-frame.left, borderY=frame.bottom-frame.top;
    int units=std::min({int(size.width)/16,int(work.right-work.left-borderX)/16,
                        int(work.bottom-work.top-borderY)/9});
    if (units<1) throw std::runtime_error("Display too small");
    panelScale=float(size.width)/(units*16);
    int width=units*16+borderX, height=units*9+borderY;
    SetWindowPos(h,nullptr,work.left+(work.right-work.left-width)/2,
                 work.top+(work.bottom-work.top-height)/2,width,height,SWP_NOZORDER|SWP_NOACTIVATE);
}

int main(int argc,char** argv) try {
    std::filesystem::current_path(std::filesystem::absolute(argv[0]).parent_path());
    SetProcessDPIAware();
    std::ifstream manifest("vehicles.txt");
    std::string id;
    while (manifest>>id) {
        if (carCount>=std::size(carIds) || id!=carIds[carCount]) throw std::runtime_error("Invalid vehicle manifest");
        ++carCount;
    }
    if (!carCount) carCount=1;
    bool explicitSize=false;
    int count=1;
    for (int i=1;i<argc;++i) {
        if (std::string(argv[i])=="--car") {
            if (++i==argc) throw std::runtime_error("Expected a car ID");
            selectedCar=0;
            while (selectedCar<carCount && std::string(argv[i])!=carIds[selectedCar]) ++selectedCar;
            if (selectedCar==carCount) throw std::runtime_error("Unknown or unavailable car");
            continue;
        }
        if (std::string(argv[i])=="--dxr") { rayEnabled=true; continue; }
        UINT j=0;
        while (j<sizeCount && std::string(argv[i])!=sizes[j].flag) ++j;
        if (j==sizeCount) argv[count++]=argv[i];
        else { requestedSize=j; explicitSize=true; }
    }
    argc=count;
    const bool interactive=argc==1 || (argc==2 &&
        (std::string(argv[1])=="--dlss" || std::string(argv[1])=="--dlaa"));
    if (interactive && !explicitSize) {
        const int height=GetSystemMetrics(SM_CYSCREEN);
        requestedSize=height>=1440 ? 2 : height>=1080 ? 1 : 0;
    }
    if (argc==2 && std::string(argv[1])=="--streamline") {
        ComPtr<IDXGIFactory6> factory;
        auto device = createDevice(factory);
        return probeStreamline(device.Get(),sizes[requestedSize].width,sizes[requestedSize].height) ? 0 : 2;
    }
    if (!interactive && explicitSize) throw std::runtime_error("Use --capture-sizes for high-resolution captures");
    if (argc==2 && std::string(argv[1])=="--capture") {
        Studio studio(nullptr);
        temporalEnabled=false;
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
        studio.history=false;
        studio.capture("hero");
        displayMode=5;
        studio.capture("ao");
        displayMode=1;
        studio.history=false;
        studio.capture("cabin");
        yaw=.76f+.025f;
        studio.capture("orbitColor",true);
        radius-=.2f;
        studio.capture("zoomColor",true);
        radius=7.05f;
        temporalEnabled=true;
        studio.draw();
        studio.history=false;
        studio.capture("taaCut");
        for (UINT j=1;j<sampleCount-1;++j) studio.draw(true);
        studio.capture("taaHero");
        studio.history=false;
        sharpenEnabled=false;
        for (UINT j=1;j<sampleCount;++j) studio.draw(true);
        studio.capture("taaUnsharpened");
        sharpenEnabled=true;
        studio.history=false;
        yaw=.76f;
        studio.draw();
        yaw+=.025f;
        studio.capture("taaOrbit");
        radius-=.2f;
        studio.capture("taaZoom");
        for (UINT j=1;j<sampleCount-1;++j) studio.draw();
        studio.capture("taaStill");
        for (bool enabled : {false,true}) {
            temporalEnabled=enabled;
            studio.history=false;
            yaw=.76f;
            radius=7.05f;
            if (enabled) for (UINT j=0;j<sampleCount;++j) studio.draw();
            for (UINT j=0;j<sampleCount;++j) {
                yaw+=.001f;
                studio.capture((enabled ? "slowTAA" : "slowMSAA")+std::to_string(j),true);
            }
        }
        return 0;
    }
    WNDCLASSW wc{};
    wc.hInstance=GetModuleHandleW(nullptr);
    wc.lpfnWndProc=windowProc;
    wc.lpszClassName=L"ShowroomNative";
    wc.hCursor=LoadCursor(nullptr,IDC_ARROW);
    if (!RegisterClassW(&wc)) throw std::runtime_error("RegisterClass failed");
    constexpr DWORD style=WS_CAPTION|WS_SYSMENU|WS_MINIMIZEBOX;
    RECT area{0,0,1280,720};
    AdjustWindowRect(&area,style,FALSE);
    HWND h=CreateWindowW(wc.lpszClassName,L"Showroom / D3D12  -  Aventador LP 700-4  |  Drag to orbit, scroll to zoom  |  1 Color  2 HDR  3 Depth  4 Motion  5 GTAO  T Temporal AA  H Status",
        style,CW_USEDEFAULT,CW_USEDEFAULT,area.right-area.left,area.bottom-area.top,nullptr,nullptr,wc.hInstance,nullptr);
    if (!h) throw std::runtime_error("CreateWindow failed");
    if (interactive) fitWindow(h,sizes[requestedSize]);
    const bool captureCars=argc>=2 && std::string(argv[argc-1])=="--capture-cars";
    const bool captureSizes=argc>=2 && std::string(argv[argc-1])=="--capture-sizes";
    const bool captureDlaa=argc==2 && std::string(argv[1])=="--capture-dlaa";
    const bool captureQuality=argc==2 && std::string(argv[1])=="--capture-dlss";
    const bool captureStatus=argc>=2 && std::string(argv[argc-1])=="--capture-status";
    showStatus=!captureQuality && !captureDlaa && !captureSizes;
    qualityEnabled=captureQuality || (argc>=2 && std::string(argv[1])=="--dlss");
    dlssEnabled=qualityEnabled || captureDlaa || (argc>=2 && std::string(argv[1])=="--dlaa");
    bool requestedNvidia=dlssEnabled;
    Studio studio(h,captureCars || captureDlaa || captureQuality || captureStatus || captureSizes);
    dlssAvailable=bool(studio.dlss);
    nvidiaFallback=requestedNvidia && !dlssAvailable;
    qualityAvailable=dlssAvailable && studio.dlss->qualityWidth && studio.dlss->qualityHeight;
    if (qualityEnabled && !qualityAvailable) {
        std::puts("DLSS Quality unavailable");
        qualityEnabled=false;
    }
    if (captureCars) {
        if (rayEnabled && !rayAvailable) return 2;
        showStatus=false;
        for (UINT i=0;i<=carCount;++i) {
            const UINT index=i%carCount;
            auto button=RenderStatus::cars[index];
            showStatus=true;
            SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,
                MAKELPARAM(button.x+RenderStatus::margin+button.w/2,button.y+RenderStatus::margin+button.h/2));
            showStatus=false;
            if (selectedCar!=index) throw std::runtime_error("Vehicle selection failed");
            for (UINT k=1;k<sampleCount;++k) studio.draw();
            std::string name=std::string(rayEnabled ? "dxr-" : "")+carIds[index];
            studio.capture(i==carCount ? name+"-return" : name,true);
            if (studio.lastRays!=rayEnabled || studio.lastDlss!=requestedNvidia ||
                studio.lastQuality!=qualityEnabled) return 2;
            if (i==carCount) {
                showStatus=true;
                studio.capture("selector",true);
            }
        }
        DestroyWindow(h);
        return 0;
    }
    if (captureSizes) {
        const bool requestedQuality=std::string(argv[1])=="--dlss";
        const std::string mode=requestedQuality ? "dlss" : requestedNvidia ? "dlaa" : "taa";
        const std::string prefix=rayEnabled ? "resolution-dxr-" : "resolution-";
        if (rayEnabled && !rayAvailable) throw std::runtime_error("DXR required for this capture");
        for (UINT j=0;j<sizeCount;++j) {
            if (j==0) {
                showStatus=true;
                SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(120,100));
                showStatus=false;
            } else SendMessageW(h,WM_KEYDOWN,'R',0);
            if (requestedSize!=(j+1)%sizeCount) throw std::runtime_error("Resolution control failed");
            studio.resize(sizes[requestedSize]);
            fitWindow(h,sizes[requestedSize]);
            for (UINT k=1;k<sampleCount;++k) studio.draw(true);
            studio.capture(prefix+mode+"-"+std::to_string(studio.H),true);
            if (studio.lastDlss!=requestedNvidia || studio.lastQuality!=requestedQuality) return 2;
            std::printf("Captured %s %ux%u\n",mode.c_str(),studio.W,studio.H);
            if (studio.H==2160) {
                showStatus=true;
                studio.capture(prefix+mode+"-panel",true);
                showStatus=false;
            }
        }
        if (rayEnabled) {
            if (!studio.lastRays) throw std::runtime_error("DXR was inactive");
            SendMessageW(h,WM_KEYDOWN,'X',0);
            for (UINT k=1;k<sampleCount;++k) studio.draw(true);
            studio.capture(prefix+mode+"-off",true);
            if (studio.lastRays) throw std::runtime_error("DXR toggle failed");
        }
        DestroyWindow(h);
        return 0;
    }
    if (captureStatus) {
        for (UINT j=1;j<sampleCount;++j) studio.draw();
        studio.capture("status",true);
        SendMessageW(h,WM_KEYDOWN,'H',0);
        studio.capture("statusHidden",true);
        SendMessageW(h,WM_KEYDOWN,'H',0);
        SendMessageW(h,WM_KEYDOWN,'3',0);
        studio.capture("statusDepth",true);
        SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(280,68));
        studio.capture("statusTaa",true);
        if (displayMode!=1 || studio.lastDlss || !temporalEnabled || GetCapture()==h)
            throw std::runtime_error("Status panel TAA selection failed");
        if (dlssAvailable) {
            SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(192,68));
            studio.capture("statusDlaa",true);
            if (!studio.lastDlss || studio.lastQuality) return 2;
        }
        if (qualityAvailable) {
            SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(88,68));
            studio.capture("statusQuality",true);
            if (!studio.lastQuality) return 2;
        }
        DestroyWindow(h);
        return 0;
    }
    if (captureDlaa || captureQuality) {
        if (!studio.dlss || (captureQuality && !qualityAvailable)) return 2;
        const std::string mode=captureQuality ? "dlss" : "dlaa";
        for (UINT j=1;j<sampleCount;++j) studio.draw(true);
        studio.capture(mode+"Hero",true);
        if (!studio.lastDlss || studio.lastQuality!=captureQuality) return 2;
        studio.history=false;
        studio.draw();
        yaw+=.025f;
        studio.capture(mode+"Orbit",true);
        radius-=.2f;
        studio.capture(mode+"Zoom",true);
        if (!studio.lastDlss) return 2;
        SendMessageW(h,WM_KEYDOWN,'D',0);
        studio.draw();
        if (studio.lastDlss || studio.accumulated!=1) throw std::runtime_error("TAA switch failed");
        SendMessageW(h,WM_KEYDOWN,'T',0);
        studio.draw();
        if (studio.accumulated) throw std::runtime_error("MSAA switch failed");
        SendMessageW(h,WM_KEYDOWN,'D',0);
        studio.history=false;
        yaw=.76f;
        radius=7.05f;
        for (UINT j=0;j<sampleCount;++j) studio.draw();
        for (UINT j=0;j<sampleCount;++j) {
            yaw+=.001f;
            studio.capture((captureQuality ? "slowDLSS" : "slowDLAA")+std::to_string(j),true);
            if (!studio.lastDlss || studio.lastQuality!=captureQuality) return 2;
        }
        if (captureQuality) {
            for (bool expected : {false,true}) {
                SendMessageW(h,WM_KEYDOWN,'Q',0);
                studio.draw();
                if (!studio.lastDlss || studio.lastQuality!=expected || studio.accumulated!=1)
                    throw std::runtime_error("Quality mode switch failed");
            }
        }
        DestroyWindow(h);
        return 0;
    }
    if (argc==2 && std::string(argv[1])=="--smoke") {
        studio.draw();
        const float startYaw = yaw;
        SendMessageW(h,WM_LBUTTONDOWN,MK_LBUTTON,MAKELPARAM(150,129));
        SendMessageW(h,WM_MOUSEMOVE,MK_LBUTTON,MAKELPARAM(350,129));
        SendMessageW(h,WM_LBUTTONUP,0,MAKELPARAM(350,129));
        if (sharpness!=100 || yaw!=startYaw) throw std::runtime_error("Sharpness drag failed");
        SendMessageW(h,WM_KEYDOWN,'S',0);
        if (sharpenEnabled) throw std::runtime_error("Sharpness toggle failed");
        SendMessageW(h,WM_KEYDOWN,VK_SUBTRACT,0);
        if (!sharpenEnabled || sharpness!=95) throw std::runtime_error("Sharpness adjustment failed");
        SendMessageW(h, WM_LBUTTONDOWN, MK_LBUTTON, MAKELPARAM(400, 300));
        SendMessageW(h, WM_MOUSEMOVE, MK_LBUTTON, MAKELPARAM(450, 315));
        SendMessageW(h, WM_LBUTTONUP, 0, MAKELPARAM(450, 315));
        if (yaw == startYaw) throw std::runtime_error("Orbit input failed");
        const float before = radius;
        SendMessageW(h, WM_MOUSEWHEEL, MAKEWPARAM(0, WHEEL_DELTA), 0);
        if (radius >= before) throw std::runtime_error("Zoom input failed");
        studio.draw();
        SendMessageW(h, WM_KEYDOWN, 'T', 0);
        studio.draw();
        if (temporalEnabled || studio.accumulated) throw std::runtime_error("Temporal reset failed");
        SendMessageW(h, WM_KEYDOWN, 'T', 0);
        studio.draw();
        if (!temporalEnabled || studio.accumulated!=1) throw std::runtime_error("Temporal restart failed");
        std::puts("Swap chain, orbit and zoom passed");
        DestroyWindow(h);
        return 0;
    }
    ShowWindow(h,SW_SHOW);
    MSG msg{};
    std::wstring lastTitle;
    while (GetMessageW(&msg,nullptr,0,0)>0) {
        bool paint = msg.message==WM_PAINT && !IsIconic(h);
        if (paint) {
            if (studio.W!=sizes[requestedSize].width) {
                studio.resize(sizes[requestedSize]);
                fitWindow(h,sizes[requestedSize]);
            }
            studio.draw();
            {
                const wchar_t* aa=displayMode!=1 ? L"Guide" : studio.lastQuality ? L"DLSS Quality" :
                    studio.lastDlss ? L"DLAA" :
                    temporalEnabled ? L"TAA" : L"MSAA";
                std::wstring title=std::wstring(L"Showroom / ")+RenderStatus::names[selectedCar]+L"  |  "+aa+
                    (rayAvailable ? (studio.lastRays ? L"  |  X DXR reflections ON" : L"  |  X DXR reflections OFF") : L"  |  DXR unavailable")+
                    (dlssAvailable ? L"  |  Q DLSS Quality/DLAA   D NVIDIA/TAA" : requestedNvidia ? L"  |  NVIDIA unavailable" : L"")+
                    L"   T Temporal on/off   H Status   1 Color   2 HDR   3 Depth   4 Motion   5 GTAO";
                if (title!=lastTitle) {
                    lastTitle=title;
                    SetWindowTextW(h,title.c_str());
                }
            }
        }
        DispatchMessageW(&msg);
        if (paint && temporalEnabled && displayMode==1 && studio.accumulated<sampleCount)
            InvalidateRect(h,nullptr,FALSE);
    }
    return 0;
} catch(const std::exception& e) {
    std::fprintf(stderr,"%s\n",e.what());
    return 1;
}
