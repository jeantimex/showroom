@echo off
setlocal
cd /d "%~dp0"
for /f "usebackq delims=" %%V in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSROOT=%%V"
if not defined VSROOT (echo Install Visual Studio C++ Build Tools and Windows SDK. & exit /b 1)
call "%VSROOT%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 -no_logo || exit /b 1
node prepare.mjs || exit /b 1
node environment.mjs || exit /b 1
node hall.mjs || exit /b 1
set "SL_FLAGS="
if exist out\streamline\include\sl.h set "SL_FLAGS=/DSHOWROOM_STREAMLINE /external:Iout\streamline\include /external:W0"
cl /nologo /std:c++17 /W4 /O2 /EHsc %SL_FLAGS% /Fo:out\ /Fe:out\showroom.exe main.cpp streamline.cpp status.cpp d3d12.lib dxgi.lib d3dcompiler.lib user32.lib gdiplus.lib
