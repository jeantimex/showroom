#pragma once
#include <cstdint>
#include <vector>

struct RenderStatus {
    static constexpr int width=324, height=169, margin=18;
    struct Button {
        int x,y,w,h;
        bool contains(int px,int py) const {
            return px>=x && px<x+w && py>=y && py<y+h;
        }
    };
    static constexpr Button qualityButton{15,36,121,27}, dlaaButton{142,36,80,27},
                            resolutionButton{15,68,293,29},
                            taaButton{228,36,80,27}, hideButton{252,132,57,27},
                            sharpButton{15,98,95,26}, slider{118,98,143,26};
    unsigned view, inputWidth, inputHeight, outputWidth, outputHeight;
    bool temporal, nvidia, quality, nvidiaAvailable, qualityAvailable, fallback;
    bool sharpen;
    int strength;
    static int scaled(int value,float scale) { return int(value*scale+.5f); }
    std::vector<uint32_t> pixels(float scale) const;
};
