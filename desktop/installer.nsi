; Built by desktop/pack-windows.mjs. Keep the install path stable because
; clients use the bundled node.exe even while the desktop app is closed.
Unicode true
RequestExecutionLevel user
SetCompressor /SOLID lzma
SetCompressorDictSize 16
ManifestDPIAware true
ManifestSupportedOS all

!include "MUI2.nsh"
!include "x64.nsh"
!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Gridmind"
!define APP_DIR "$LOCALAPPDATA\Programs\Gridmind"

Name "Gridmind"
OutFile "${OUTPUT}"
InstallDir "${APP_DIR}"
BrandingText "Gridmind ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Gridmind"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Gridmind Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Gridmind contributors"

!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "Gridmind will install for your Windows account. Your projects and local memory stay in their original folders.$\r$\n$\r$\nClose Gridmind and any agent sessions using its project memory before continuing."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\Gridmind.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Open Gridmind"
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

; An Electron process or an independent MCP connection can hold either
; executable open. Check before replacing any files, without killing clients.
!macro CheckClosed REL
  ${If} ${FileExists} "$INSTDIR\${REL}"
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${REL}", i 0x40000000, i 0, p 0, i 3, i 0, p 0) p.r0'
    ${If} $0 == -1
      MessageBox MB_OK|MB_ICONSTOP "Close Gridmind and any clients using Gridmind project memory, then try again." /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
    System::Call 'kernel32::CloseHandle(p r0)'
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "This build requires 64-bit Windows." /SD IDOK
    Abort
  ${EndIf}
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "${APP_DIR}"
FunctionEnd

Section "Gridmind"
  ReadRegStr $1 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} ${FileExists} "$INSTDIR\*.*"
  ${AndIf} $1 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "The installation folder is already in use. Move it before installing Gridmind.$\r$\n$INSTDIR" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro CheckClosed "Gridmind.exe"
  !insertmacro CheckClosed "resources\runtime\node.exe"

  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${SOURCE}\*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Gridmind"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Gridmind.exe,0"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${UNINSTALL_KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
  ${IfNot} ${FileExists} "$SMPROGRAMS\Gridmind.lnk"
    CreateShortcut "$SMPROGRAMS\Gridmind.lnk" "$INSTDIR\Gridmind.exe"
    WriteRegDWORD HKCU "${UNINSTALL_KEY}" "StartMenu" 1
  ${EndIf}
  ${IfNot} ${FileExists} "$DESKTOP\Gridmind.lnk"
    CreateShortcut "$DESKTOP\Gridmind.lnk" "$INSTDIR\Gridmind.exe"
    WriteRegDWORD HKCU "${UNINSTALL_KEY}" "Desktop" 1
  ${EndIf}
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  ReadRegStr $1 HKCU "${UNINSTALL_KEY}" "InstallLocation"
  ${If} $INSTDIR != "${APP_DIR}"
  ${OrIf} $1 != $INSTDIR
    MessageBox MB_OK|MB_ICONSTOP "The installation location could not be verified." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  !insertmacro CheckClosed "Gridmind.exe"
  !insertmacro CheckClosed "resources\runtime\node.exe"

  ; Delete only packaged files. Preserve settings and user-created folders.
  !include "${FILE_LIST}"
  ReadRegDWORD $1 HKCU "${UNINSTALL_KEY}" "StartMenu"
  ${If} $1 == 1
    Delete "$SMPROGRAMS\Gridmind.lnk"
  ${EndIf}
  ReadRegDWORD $1 HKCU "${UNINSTALL_KEY}" "Desktop"
  ${If} $1 == 1
    Delete "$DESKTOP\Gridmind.lnk"
  ${EndIf}
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd
