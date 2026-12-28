Unicode true
ManifestDPIAware true
ManifestSupportedOS all
RequestExecutionLevel user
SetCompressor /SOLID lzma
CRCCheck force
ShowInstDetails nevershow
ShowUninstDetails nevershow

!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!include "Win\COM.nsh"
!define TITLE "Madlen Photo"
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Auskraft.PhotoGlass"
!define BINDIR "..\dist\windows"
Name "${TITLE}"
OutFile "..\dist\PhotoGlass-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\Auskraft\PhotoGlass"
BrandingText "Auskraft · PhotoGlass ${APPVERSION}"
Caption "Установка ${TITLE}"
UninstallCaption "Удаление ${TITLE}"
VIProductVersion "${APPVERSION}.0"
VIAddVersionKey "ProductName" "Madlen Photo"
VIAddVersionKey "FileDescription" "Установка Madlen Photo"
VIAddVersionKey "CompanyName" "Auskraft"
VIAddVersionKey "LegalCopyright" "© Auskraft"
VIAddVersionKey "FileVersion" "${APPVERSION}"
VIAddVersionKey "ProductVersion" "${APPVERSION}"

!define MUI_ICON "..\dist\PhotoGlass.ico"
!define MUI_UNICON "..\dist\PhotoGlass.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\dist\welcome.bmp"
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH "FitControl"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "..\dist\welcome.bmp"
!define MUI_WELCOMEPAGE_TITLE "Установить Madlen Photo"
!define MUI_WELCOMEPAGE_TEXT "Готовьте фотографии для сайта, каталога и печати. Редактор работает на вашем компьютере.$\r$\n$\r$\nПриложение установится для текущего пользователя Windows. Для запуска появится ярлык в меню «Пуск».$\r$\n$\r$\nВерсия ${APPVERSION}  ·  Auskraft"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_TITLE "Madlen Photo готово к работе"
!define MUI_FINISHPAGE_TEXT "Добавьте свои фото или попробуйте редактор на примерах. Режим «Для каталога 1С» уже включён."
!define MUI_FINISHPAGE_RUN "$INSTDIR\PhotoGlass.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Открыть Madlen Photo"
!define MUI_FINISHPAGE_SHOWREADME
!define MUI_FINISHPAGE_SHOWREADME_TEXT "Создать ярлык на рабочем столе"
!define MUI_FINISHPAGE_SHOWREADME_FUNCTION DesktopLink
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "Russian"

!macro CheckRunning
  System::Call 'kernel32::OpenMutexW(i 0x00100000, i 0, w "Local\Auskraft.PhotoGlass.Running") p.r0'
  ${If} $0 != 0
    System::Call 'kernel32::CloseHandle(p r0)'
    MessageBox MB_ICONINFORMATION|MB_OK "Закройте Madlen Photo и повторите попытку." /SD IDOK
    SetErrorLevel 2
    Abort
  ${EndIf}
!macroend

Function .onInit
  SetShellVarContext current
  !insertmacro CheckRunning
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 528040
    MessageBox MB_ICONINFORMATION|MB_OK "Для Madlen Photo нужен .NET Framework 4.8. Обновите Windows или откройте автономный файл PhotoGlass.html из того же выпуска." /SD IDOK
    SetErrorLevel 3
    Abort
  ${EndIf}
FunctionEnd

Function un.onInit
  SetShellVarContext current
  !insertmacro CheckRunning
  ${If} ${RunningX64}
    SetRegView 64
  ${EndIf}
FunctionEnd

Function DesktopLink
  ${Unless} ${FileExists} "$DESKTOP\Madlen Photo.lnk"
    CreateShortcut "$DESKTOP\Madlen Photo.lnk" "$INSTDIR\PhotoGlass.exe"
  ${EndUnless}
FunctionEnd

Section "Madlen Photo" Main
  SetOverwrite on
  SetOutPath "$INSTDIR"
  File "${BINDIR}\PhotoGlass.exe"
  File "${BINDIR}\PhotoGlass.exe.config"
  SetOutPath "$INSTDIR\runtime"
  File "${BINDIR}\runtime\Microsoft.Web.WebView2.Core.dll"
  File "${BINDIR}\runtime\Microsoft.Web.WebView2.WinForms.dll"
  !macro Loader arch
    SetOutPath "$INSTDIR\runtime\${arch}"
    File "${BINDIR}\runtime\${arch}\WebView2Loader.dll"
  !macroend
  !insertmacro Loader "x64"
  !insertmacro Loader "x86"
  !insertmacro Loader "arm64"
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  ${Unless} ${FileExists} "$SMPROGRAMS\Madlen Photo.lnk"
    CreateShortcut "$SMPROGRAMS\Madlen Photo.lnk" "$INSTDIR\PhotoGlass.exe"
  ${EndUnless}
  WriteRegStr HKCU "${KEY}" "DisplayName" "${TITLE}"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\PhotoGlass.exe"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${APPVERSION}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "Publisher" "Auskraft"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "https://github.com/Auskraft/PhotoGlass"
  WriteRegStr HKCU "${KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" $0
SectionEnd

!macro RemoveAppLink path
  ; A user can change or replace a shortcut after installation.
  ; Ask Windows for its current target before deleting it.
  ${If} ${FileExists} "${path}"
    !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
    ${If} $0 P<> 0
      ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
      ${If} $1 P<> 0
        ${IPersistFile::Load} $1 '("${path}",0).r2'
        ${If} $2 = 0
          ${IShellLink::GetPath} $0 '(.r3,${NSIS_MAX_STRLEN},0,0).r2'
          ${If} $2 = 0
          ${AndIf} $3 == "$INSTDIR\PhotoGlass.exe"
            Delete "${path}"
          ${EndIf}
        ${EndIf}
        ${IUnknown::Release} $1 ""
      ${EndIf}
      ${IUnknown::Release} $0 ""
    ${EndIf}
  ${EndIf}
!macroend

Section "Uninstall"
  !insertmacro RemoveAppLink "$SMPROGRAMS\Madlen Photo.lnk"
  !insertmacro RemoveAppLink "$DESKTOP\Madlen Photo.lnk"
  Delete "$INSTDIR\runtime\x64\WebView2Loader.dll"
  Delete "$INSTDIR\runtime\x86\WebView2Loader.dll"
  Delete "$INSTDIR\runtime\arm64\WebView2Loader.dll"
  RMDir "$INSTDIR\runtime\x64"
  RMDir "$INSTDIR\runtime\x86"
  RMDir "$INSTDIR\runtime\arm64"
  Delete "$INSTDIR\runtime\Microsoft.Web.WebView2.Core.dll"
  Delete "$INSTDIR\runtime\Microsoft.Web.WebView2.WinForms.dll"
  RMDir "$INSTDIR\runtime"
  Delete "$INSTDIR\PhotoGlass.exe"
  Delete "$INSTDIR\PhotoGlass.exe.config"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
