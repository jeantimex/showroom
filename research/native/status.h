#pragma once
#include <cstdint>
#include <vector>

struct RenderStatus {
    static constexpr int width=324, height=136, margin=18;
    struct Button {
        int x,y,w,h;
        bool contains(int px,int py) const {
            return px>=x && px<x+w && py>=y && py<y+h;
        }
    };
    static constexpr Button qualityButton{15,36,121,27}, dlaaButton{142,36,80,27},
                            taaButton{228,36,80,27}, hideButton{252,99,57,27};
    unsigned view, inputWidth, inputHeight, outputWidth, outputHeight;
    bool temporal, nvidia, quality, nvidiaAvailable, qualityAvailable, fallback;
    std::vector<uint32_t> pixels() const;
};
