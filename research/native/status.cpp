#define NOMINMAX
#include <windows.h>
#include <gdiplus.h>
#include <stdexcept>
#include <string>
#include "status.h"

namespace {
struct GraphicsSession {
    ULONG_PTR token{};
    GraphicsSession() {
        Gdiplus::GdiplusStartupInput input;
        if (Gdiplus::GdiplusStartup(&token,&input,nullptr)!=Gdiplus::Ok)
            throw std::runtime_error("Cannot start status panel graphics");
    }
    ~GraphicsSession() { Gdiplus::GdiplusShutdown(token); }
};
}

// Only rasterized on a status change. The compositor reads premultiplied
// ARGB after grading, so neither accumulated history nor HDR contains text.
std::vector<uint32_t> RenderStatus::pixels() const {
    using namespace Gdiplus;
    static GraphicsSession session;
    std::vector<uint32_t> data(3+width*height);
    data[0]=width;
    data[1]=height;
    data[2]=margin;
    Bitmap bitmap(width,height,width*4,PixelFormat32bppPARGB,
                  reinterpret_cast<BYTE*>(data.data()+3));
    Graphics g(&bitmap);
    g.SetSmoothingMode(SmoothingModeAntiAlias);
    g.SetTextRenderingHint(TextRenderingHintAntiAliasGridFit);
    const Color lime(0xffc2f673), ink(0xff142210), white(0xfff3f6fb), muted(0xffbec8d2);
    FontFamily family(L"Segoe UI");
    Font caption(&family,12,FontStyleBold,UnitPixel);
    Font normal(&family,13,FontStyleRegular,UnitPixel);
    Font number(&family,16,FontStyleBold,UnitPixel);
    auto box=[&](int x,int y,int w,int h,int r,Color color) {
        GraphicsPath path;
        int d=r*2;
        path.AddArc(x,y,d,d,180,90);
        path.AddArc(x+w-d,y,d,d,270,90);
        path.AddArc(x+w-d,y+h-d,d,d,0,90);
        path.AddArc(x,y+h-d,d,d,90,90);
        path.CloseFigure();
        SolidBrush brush(color);
        g.FillPath(&brush,&path);
    };
    auto label=[&](const std::wstring& text,const Font& font,Color color,int x,int y,int w,int h,
                   StringAlignment align=StringAlignmentNear) {
        SolidBrush brush(color);
        StringFormat format(StringFormatFlagsNoWrap);
        format.SetAlignment(align);
        format.SetLineAlignment(StringAlignmentCenter);
        g.DrawString(text.c_str(),-1,&font,RectF(float(x),float(y),float(w),float(h)),&format,&brush);
    };
    box(0,0,width-1,height-1,13,Color(234,12,18,25));
    const wchar_t* views[]={L"",L"COLOR",L"HDR",L"DEPTH",L"MOTION",L"GTAO"};
    label(views[view],caption,muted,14,7,135,23);
    label(L"4\u00d7 MSAA   ON",caption,lime,155,7,154,23,StringAlignmentFar);
    auto chip=[&](Button b,const wchar_t* name,bool active,bool available) {
        box(b.x,b.y,b.w,b.h,6,active ? lime : Color(255,42,51,62));
        label(name,caption,active ? ink : available ? white : Color(0xff87929f),
              b.x,b.y-1,b.w,b.h+1,StringAlignmentCenter);
    };
    chip(qualityButton,L"DLSS Quality",quality,qualityAvailable);
    chip(dlaaButton,L"DLAA",nvidia && !quality,nvidiaAvailable);
    chip(taaButton,L"TAA",temporal && !nvidia,true);
    auto size=[](unsigned w,unsigned h) { return std::to_wstring(w)+L" \u00d7 "+std::to_wstring(h); };
    label(size(inputWidth,inputHeight)+L"  \u2192  "+size(outputWidth,outputHeight),
          number,white,13,68,244,29);
    label(std::to_wstring((inputWidth*100+outputWidth/2)/outputWidth)+L"%",
          caption,muted,251,68,58,29,StringAlignmentFar);
    const wchar_t* hint=view!=1 ? L"1  Return to color" :
        fallback ? L"NVIDIA unavailable  /  Native mode" :
        !temporal ? L"Temporal off     T  Restore" :
        !nvidiaAvailable ? L"T  Off     Launch with --dlss for NVIDIA" :
        !nvidia ? L"D  NVIDIA     T  Temporal off" :
        qualityAvailable ? L"Q  Quality / DLAA     D  TAA     T  Off" :
        L"D  DLAA / TAA     T  Off";
    label(hint,normal,muted,14,99,245,27);
    label(L"H  Hide",normal,white,hideButton.x,hideButton.y,hideButton.w,hideButton.h,StringAlignmentFar);
    g.Flush(FlushIntentionSync);
    return data;
}
