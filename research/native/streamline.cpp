#define NOMINMAX
#include <cstdio>
#include <cstring>
#include <filesystem>
#include "streamline.h"

#ifdef SHOWROOM_STREAMLINE
#include <sl.h>
#include <sl_helpers.h>
#include <sl_security.h>

namespace {
struct Runtime : Dlss {
    HMODULE module = nullptr;
    PFun_slShutdown* shutdown = nullptr;
    PFun_slFreeResources* release = nullptr;
    PFun_slGetNewFrameToken* token = nullptr;
    PFun_slSetConstants* constants = nullptr;
    PFun_slEvaluateFeature* evaluateFeature = nullptr;
    PFun_slDLSSSetOptions* setOptions = nullptr;
    sl::DLSSMode mode = sl::DLSSMode::eOff;
    sl::ViewportHandle viewport{0};
    sl::Extent extent{};
    UINT index = 0;
    Runtime() = default;
    Runtime(const Runtime&) = delete;
    Runtime& operator=(const Runtime&) = delete;
    ~Runtime() {
        if (release && mode!=sl::DLSSMode::eOff) release(sl::kFeatureDLSS,viewport);
        if (shutdown) shutdown();
        if (module) FreeLibrary(module);
    }
    bool upgrade(void** swapChain) override;
    bool resize(UINT width, UINT height) override;
    bool releaseMode();
    bool evaluate(const DlssFrame& frame) override;

    template<class T> T* load(const char* name) const {
        FARPROC address = GetProcAddress(module,name);
        if (!address) throw std::runtime_error(std::string("Missing Streamline export: ")+name);
        T* function;
        static_assert(sizeof(function)==sizeof(address));
        std::memcpy(&function,&address,sizeof(function));
        return function;
    }
};

bool ok(const char* operation, sl::Result result) {
    std::printf("%s: %s\n",operation,sl::getResultAsStr(result));
    return result==sl::Result::eOk;
}

bool querySettings(Runtime& runtime, UINT width, UINT height) {
    auto getFunction = runtime.load<PFun_slGetFeatureFunction>("slGetFeatureFunction");
    void* address = nullptr;
    if (!ok("slDLSSGetOptimalSettings lookup",
            getFunction(sl::kFeatureDLSS,"slDLSSGetOptimalSettings",address)) || !address) return false;
    auto optimal = reinterpret_cast<PFun_slDLSSGetOptimalSettings*>(address);
    bool valid = true;
    for (auto mode : {sl::DLSSMode::eDLAA,sl::DLSSMode::eMaxQuality}) {
        sl::DLSSOptions options{};
        options.mode = mode;
        options.outputWidth = width;
        options.outputHeight = height;
        sl::DLSSOptimalSettings settings{};
        const bool dlaa = mode==sl::DLSSMode::eDLAA;
        if (!ok(dlaa ? "DLAA" : "DLSS Quality",optimal(options,settings))) {
            valid = false;
            continue;
        }
        const auto w = settings.optimalRenderWidth, h = settings.optimalRenderHeight;
        std::printf("  recommended input %ux%u -> output %ux%u\n",w,h,width,height);
        if (dlaa) {
            if (w!=width || h!=height) valid=false;
        } else if (w && h && w<width && h<height) {
            runtime.qualityWidth=w;
            runtime.qualityHeight=h;
        } else valid=false;
    }
    return valid;
}
}

static bool start(Runtime& runtime, ID3D12Device* device, UINT width, UINT height, bool probe) {
    const auto directory = std::filesystem::current_path() / "streamline" / "bin" / "x64";
    const auto library = directory / "sl.interposer.dll";
    if (!std::filesystem::is_regular_file(library) ||
        !sl::security::verifyEmbeddedSignature(library.c_str())) {
        std::fputs("Streamline runtime missing or signature invalid. Native TAA remains available.\n",stderr);
        return false;
    }
    const wchar_t* path = directory.c_str();
    constexpr sl::Feature features[] = {sl::kFeatureDLSS,sl::kFeatureDLSS_RR,
        sl::kFeatureDLSS_G,sl::kFeatureReflex,sl::kFeaturePCL};
    sl::Preferences pref{};
    pref.engineVersion = "1.0.0";
    pref.projectId = "922b17ad-3e84-45cb-8e48-c6b3977c3af9";
    pref.flags = sl::PreferenceFlags::eUseManualHooking | sl::PreferenceFlags::eDisableCLStateTracking;
    pref.pathsToPlugins = &path;
    pref.numPathsToPlugins = 1;
    pref.featuresToLoad = features;
    pref.numFeaturesToLoad = probe ? UINT(std::size(features)) : 1;
    runtime.module = LoadLibraryExW(library.c_str(),nullptr,
        LOAD_LIBRARY_SEARCH_DLL_LOAD_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32);
    if (!runtime.module) {
        std::fprintf(stderr,"Cannot load Streamline interposer (Win32 %lu)\n",GetLastError());
        return false;
    }
    std::printf("Streamline SDK %d.%d.%d (D3D12)\n",
                SL_VERSION_MAJOR,SL_VERSION_MINOR,SL_VERSION_PATCH);
    auto init = runtime.load<PFun_slInit>("slInit");
    auto shutdown = runtime.load<PFun_slShutdown>("slShutdown");
    auto setDevice = runtime.load<PFun_slSetD3DDevice>("slSetD3DDevice");
    auto supported = runtime.load<PFun_slIsFeatureSupported>("slIsFeatureSupported");
    auto version = runtime.load<PFun_slGetFeatureVersion>("slGetFeatureVersion");
    if (!ok("slInit",init(pref,sl::kSDKVersion))) return false;
    runtime.shutdown = shutdown;
    if (!ok("slSetD3DDevice",setDevice(device))) return false;

    LUID luid = device->GetAdapterLuid();
    sl::AdapterInfo adapter{};
    adapter.deviceLUID = reinterpret_cast<uint8_t*>(&luid);
    adapter.deviceLUIDSizeInBytes = sizeof(luid);
    if (!probe) return ok("DLSS support",supported(sl::kFeatureDLSS,adapter));
    bool ready = false;
    for (auto feature : features) {
        if (!ok(sl::getFeatureAsStr(feature),supported(feature,adapter))) continue;
        sl::FeatureVersion v{};
        if (version(feature,v)==sl::Result::eOk && v.versionNGX)
            std::printf("  NGX %s\n",v.versionNGX.toStr().c_str());
        if (feature==sl::kFeatureDLSS) ready=querySettings(runtime,width,height);
    }
    if (!std::filesystem::is_regular_file(directory / "sl.dlss_nr.dll"))
        std::puts("DLSS_NR: plugin absent in local SDK, hardware support unknown");
    return ready;
}

bool probeStreamline(ID3D12Device* device, UINT width, UINT height) {
    Runtime runtime;
    if (!start(runtime,device,width,height,true)) return false;
    auto shutdown = runtime.shutdown;
    runtime.shutdown = nullptr;
    return ok("slShutdown",shutdown());
}

bool Runtime::upgrade(void** chain) {
    return ok("slUpgradeInterface",load<PFun_slUpgradeInterface>("slUpgradeInterface")(chain));
}

std::unique_ptr<Dlss> createDlss(ID3D12Device* device, UINT width, UINT height) {
    auto r = std::make_unique<Runtime>();
    if (!start(*r,device,width,height,false)) return {};
    if (!r->resize(width,height)) return {};
    r->token = r->load<PFun_slGetNewFrameToken>("slGetNewFrameToken");
    r->constants = r->load<PFun_slSetConstants>("slSetConstants");
    r->evaluateFeature = r->load<PFun_slEvaluateFeature>("slEvaluateFeature");
    auto get = r->load<PFun_slGetFeatureFunction>("slGetFeatureFunction");
    void* address = nullptr;
    if (!ok("DLSS options lookup",get(sl::kFeatureDLSS,"slDLSSSetOptions",address)) || !address)
        return {};
    r->setOptions = reinterpret_cast<PFun_slDLSSSetOptions*>(address);
    r->release = r->load<PFun_slFreeResources>("slFreeResources");
    return r;
}

// The previous frame's fence has completed. Avoid deferred NGX destruction
// across a mode change, swap-chain resize or immediate window close.
bool Runtime::releaseMode() {
    if (mode==sl::DLSSMode::eOff) return true;
    if (!ok("slFreeResources",release(sl::kFeatureDLSS,viewport))) return false;
    mode=sl::DLSSMode::eOff;
    return true;
}

bool Runtime::resize(UINT width,UINT height) {
    if (!releaseMode()) return false;
    qualityWidth=qualityHeight=0;
    extent={0,0,width,height};
    // Keep DLAA available when Quality sizing is unavailable.
    querySettings(*this,width,height);
    return true;
}

bool Runtime::evaluate(const DlssFrame& f) {
    using namespace DirectX;
    auto requested=f.quality ? sl::DLSSMode::eMaxQuality : sl::DLSSMode::eDLAA;
    bool change=mode!=requested;
    if (change) {
        if (!releaseMode()) return false;
        sl::DLSSOptions options{};
        options.mode=requested;
        options.outputWidth=extent.width;
        options.outputHeight=extent.height;
        options.useAutoExposure=sl::Boolean::eTrue;
        if (!ok(f.quality ? "DLSS Quality options" : "DLAA options",setOptions(viewport,options)))
            return false;
        mode=requested;
    }
    const sl::Extent render=f.quality ? sl::Extent{0,0,qualityWidth,qualityHeight} : extent;
    sl::FrameToken* frame = nullptr;
    ++index;
    auto result = token(frame,&index);
    if (result!=sl::Result::eOk) return ok("slGetNewFrameToken",result);
    auto matrix = [](FXMMATRIX m) {
        sl::float4x4 out;
        XMFLOAT4X4 a;
        XMStoreFloat4x4(&a,m);
        for (int i=0;i<4;++i) out[i]={a(i,0),a(i,1),a(i,2),a(i,3)};
        return out;
    };
    auto view = XMLoadFloat4x4(&f.view);
    auto proj = XMLoadFloat4x4(&f.projection);
    auto inv = XMMatrixInverse(nullptr,view);
    auto axis = [&](int i,float sign=1.f) {
        XMFLOAT3 a;
        XMStoreFloat3(&a,XMVectorScale(inv.r[i],sign));
        return sl::float3(a.x,a.y,a.z);
    };
    auto reprojection = f.reset ? XMMatrixIdentity() :
        XMMatrixInverse(nullptr,view*proj)*XMLoadFloat4x4(&f.previous);
    sl::Constants c{};
    c.cameraViewToClip=matrix(proj);
    c.clipToCameraView=matrix(XMMatrixInverse(nullptr,proj));
    c.clipToPrevClip=matrix(reprojection);
    c.prevClipToClip=matrix(XMMatrixInverse(nullptr,reprojection));
    c.cameraRight=axis(0);
    c.cameraUp=axis(1);
    c.cameraFwd=axis(2,-1);
    c.cameraPos=axis(3);
    c.cameraNear=f.nearZ;
    c.cameraFar=f.farZ;
    c.cameraFOV=f.fov;
    c.cameraAspectRatio=float(extent.width)/extent.height;
    // Streamline takes the projected image displacement. The renderer
    // records the opposite quantity, the sample grid offset in pixels.
    c.jitterOffset={-f.jitter.x,-f.jitter.y};
    c.mvecScale={1.f/render.width,1.f/render.height};
    c.cameraMotionIncluded=sl::Boolean::eTrue;
    c.depthInverted=c.motionVectors3D=sl::Boolean::eFalse;
    c.reset=f.reset ? sl::Boolean::eTrue : sl::Boolean::eFalse;
    result=constants(c,*frame,viewport);
    if (result!=sl::Result::eOk) return ok("slSetConstants",result);

    constexpr auto tex=sl::ResourceType::eTex2d;
    constexpr auto read=D3D12_RESOURCE_STATE_NON_PIXEL_SHADER_RESOURCE;
    sl::Resource color(tex,f.color,read), depth(tex,f.depth,read), motion(tex,f.motion,read);
    sl::Resource output(tex,f.output,D3D12_RESOURCE_STATE_UNORDERED_ACCESS);
    // Supply the tags directly with evaluation. The renderer retains all
    // four resources until the queue fence completes after presentation.
    constexpr auto life=sl::ResourceLifecycle::eValidUntilPresent;
    sl::ResourceTag input(&color,sl::kBufferTypeScalingInputColor,life,&render);
    sl::ResourceTag z(&depth,sl::kBufferTypeDepth,life,&render);
    sl::ResourceTag mv(&motion,sl::kBufferTypeMotionVectors,life,&render);
    sl::ResourceTag out(&output,sl::kBufferTypeScalingOutputColor,life,&extent);
    const sl::BaseStructure* inputs[]={&viewport,&input,&z,&mv,&out};
    result=evaluateFeature(sl::kFeatureDLSS,*frame,inputs,UINT(std::size(inputs)),f.list);
    if (change || result!=sl::Result::eOk)
        return ok(f.quality ? "slEvaluateFeature (DLSS Quality)" : "slEvaluateFeature (DLAA)",result);
    return true;
}
#else
std::unique_ptr<Dlss> createDlss(ID3D12Device*, UINT, UINT) { return {}; }
bool probeStreamline(ID3D12Device*, UINT, UINT) {
    std::fputs("Streamline omitted. Run setup-streamline.ps1 and rebuild. Native TAA remains available.\n",stderr);
    return false;
}
#endif
