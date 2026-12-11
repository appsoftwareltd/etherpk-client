; What the Windows installer adds to the registry, for this account only (ADR 0234).
;
; EtherPK can open Markdown files, and is listed in Settings > Default apps so the person can make it
; their program for them. Windows lets no program make itself the default: that stays with whatever
; the person has, until they choose otherwise. PDFs, EBooks, pictures, CSV and text files offer EtherPK
; under "Open with" only. A folder offers "Open with EtherPK" in its menu, and so does the space inside
; one. The app's folder is added to this account's Path, so `EtherPK` starts it from a terminal.

; electron-builder includes this file before its own LogicLib in the uninstaller pass, so it brings its own.
!include "LogicLib.nsh"
!include "WinMessages.nsh"

; A Path near the longest string this installer holds may not have been read whole, so it is never written.
!define /math ETHERPK_PATH_LIMIT ${NSIS_MAX_STRLEN} - 512

!macro etherpkOpenWith EXTENSION PROG_ID
  WriteRegStr HKCU "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROG_ID}" ""
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\SupportedTypes" "${EXTENSION}" ""
!macroend

!macro etherpkNotOpenWith EXTENSION PROG_ID
  DeleteRegValue HKCU "Software\Classes\${EXTENSION}\OpenWithProgids" "${PROG_ID}"
!macroend

; Each type, in both lists. Written out because NSIS has no loop over a list at compile time.
!macro etherpkEachType MACRO
  !insertmacro ${MACRO} ".md" "EtherPK.Markdown"
  !insertmacro ${MACRO} ".markdown" "EtherPK.Markdown"
  !insertmacro ${MACRO} ".mdown" "EtherPK.Markdown"
  !insertmacro ${MACRO} ".mkd" "EtherPK.Markdown"
  !insertmacro ${MACRO} ".pdf" "EtherPK.File"
  !insertmacro ${MACRO} ".epub" "EtherPK.File"
  !insertmacro ${MACRO} ".png" "EtherPK.File"
  !insertmacro ${MACRO} ".jpg" "EtherPK.File"
  !insertmacro ${MACRO} ".jpeg" "EtherPK.File"
  !insertmacro ${MACRO} ".gif" "EtherPK.File"
  !insertmacro ${MACRO} ".webp" "EtherPK.File"
  !insertmacro ${MACRO} ".svg" "EtherPK.File"
  !insertmacro ${MACRO} ".csv" "EtherPK.File"
  !insertmacro ${MACRO} ".txt" "EtherPK.File"
!macroend

!ifndef BUILD_UNINSTALLER
; Add the app's folder to this account's Path, once. A Path this account does not have, or one too long
; to be read whole, is left as it is: writing it back could lose what was not read.
Function etherpkAddToPath
  ClearErrors
  ReadRegStr $R0 HKCU "Environment" "Path"
  ${If} ${Errors}
    Return
  ${EndIf}
  StrLen $R1 $R0
  ${If} $R1 >= ${ETHERPK_PATH_LIMIT}
    Return
  ${EndIf}
  ; Each entry, compared whole and without case, as Windows compares paths.
  StrCpy $R3 ""
  StrCpy $R4 0
  ${Do}
    StrCpy $R5 $R0 1 $R4
    ${If} $R5 == ";"
    ${OrIf} $R5 == ""
      ${If} $R3 == "$INSTDIR"
        Return
      ${EndIf}
      StrCpy $R3 ""
    ${Else}
      StrCpy $R3 "$R3$R5"
    ${EndIf}
    IntOp $R4 $R4 + 1
  ${LoopUntil} $R5 == ""
  StrCpy $R6 $R0 1 -1
  ${If} $R0 == ""
  ${OrIf} $R6 == ";"
    StrCpy $R0 "$R0$INSTDIR"
  ${Else}
    StrCpy $R0 "$R0;$INSTDIR"
  ${EndIf}
  WriteRegExpandStr HKCU "Environment" "Path" $R0
  SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
FunctionEnd
!endif

!ifdef BUILD_UNINSTALLER
; Take the app's folder out of this account's Path, and nothing else.
Function un.etherpkRemoveFromPath
  ClearErrors
  ReadRegStr $R0 HKCU "Environment" "Path"
  ${If} ${Errors}
    Return
  ${EndIf}
  StrLen $R1 $R0
  ${If} $R1 >= ${ETHERPK_PATH_LIMIT}
    Return
  ${EndIf}
  StrCpy $R2 ""
  StrCpy $R3 ""
  StrCpy $R4 0
  StrCpy $R6 0
  ${Do}
    StrCpy $R5 $R0 1 $R4
    ${If} $R5 == ";"
    ${OrIf} $R5 == ""
      ${If} $R3 == "$INSTDIR"
        StrCpy $R6 1
      ${ElseIf} $R2 == ""
        StrCpy $R2 $R3
      ${Else}
        StrCpy $R2 "$R2;$R3"
      ${EndIf}
      StrCpy $R3 ""
    ${Else}
      StrCpy $R3 "$R3$R5"
    ${EndIf}
    IntOp $R4 $R4 + 1
  ${LoopUntil} $R5 == ""
  ${If} $R6 == 1
    WriteRegExpandStr HKCU "Environment" "Path" $R2
    SendMessage ${HWND_BROADCAST} ${WM_SETTINGCHANGE} 0 "STR:Environment" /TIMEOUT=5000
  ${EndIf}
FunctionEnd
!endif

!macro customInstall
  WriteRegStr HKCU "Software\Classes\EtherPK.Markdown" "" "Markdown document"
  WriteRegStr HKCU "Software\Classes\EtherPK.Markdown\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\EtherPK.Markdown\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\EtherPK.File" "" "File opened with EtherPK"
  WriteRegStr HKCU "Software\Classes\EtherPK.File\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}" "FriendlyAppName" "EtherPK"
  WriteRegStr HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  !insertmacro etherpkEachType etherpkOpenWith

  ; Listed in Settings > Default apps, where the person can make EtherPK their program for Markdown.
  WriteRegStr HKCU "Software\EtherPK\Capabilities" "ApplicationName" "EtherPK"
  WriteRegStr HKCU "Software\EtherPK\Capabilities" "ApplicationDescription" "Notes, journals and tasks"
  WriteRegStr HKCU "Software\EtherPK\Capabilities\FileAssociations" ".md" "EtherPK.Markdown"
  WriteRegStr HKCU "Software\EtherPK\Capabilities\FileAssociations" ".markdown" "EtherPK.Markdown"
  WriteRegStr HKCU "Software\EtherPK\Capabilities\FileAssociations" ".mdown" "EtherPK.Markdown"
  WriteRegStr HKCU "Software\EtherPK\Capabilities\FileAssociations" ".mkd" "EtherPK.Markdown"
  WriteRegStr HKCU "Software\EtherPK\Capabilities\URLAssociations" "etherpk" "etherpk"
  WriteRegStr HKCU "Software\RegisteredApplications" "EtherPK" "Software\EtherPK\Capabilities"

  ; "Open with EtherPK" on a folder, and on the space inside an open one.
  WriteRegStr HKCU "Software\Classes\Directory\shell\EtherPK" "" "Open with EtherPK"
  WriteRegStr HKCU "Software\Classes\Directory\shell\EtherPK" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\Directory\shell\EtherPK\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\EtherPK" "" "Open with EtherPK"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\EtherPK" "Icon" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\Directory\Background\shell\EtherPK\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%V"'

  ; etherpk: links, as a task reference writes them.
  WriteRegStr HKCU "Software\Classes\etherpk" "" "URL:EtherPK link"
  WriteRegStr HKCU "Software\Classes\etherpk" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\etherpk\DefaultIcon" "" "$INSTDIR\${APP_EXECUTABLE_FILENAME},0"
  WriteRegStr HKCU "Software\Classes\etherpk\shell\open\command" "" '"$INSTDIR\${APP_EXECUTABLE_FILENAME}" "%1"'

  Call etherpkAddToPath
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ; An update runs the old version's uninstaller, and the new version has written these already or will.
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Classes\EtherPK.Markdown"
    DeleteRegKey HKCU "Software\Classes\EtherPK.File"
    !insertmacro etherpkEachType etherpkNotOpenWith
    DeleteRegKey HKCU "Software\Classes\Applications\${APP_EXECUTABLE_FILENAME}"
    DeleteRegValue HKCU "Software\RegisteredApplications" "EtherPK"
    DeleteRegKey HKCU "Software\EtherPK\Capabilities"
    DeleteRegKey /ifempty HKCU "Software\EtherPK"
    DeleteRegKey HKCU "Software\Classes\Directory\shell\EtherPK"
    DeleteRegKey HKCU "Software\Classes\Directory\Background\shell\EtherPK"
    DeleteRegKey HKCU "Software\Classes\etherpk"
    Call un.etherpkRemoveFromPath
    System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
  ${endIf}
!macroend

; Waits until EtherPK is closed, in place of the builder's own check, which ends the program at once and
; with it what was typed a moment ago. Windows lets no one write to a program that is running, which is
; how it is known to be.
!macro customCheckAppRunning
  !define CHECK_ID ${__LINE__}
  StrCpy $R9 0
  etherpk_check_${CHECK_ID}:
  ${if} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    ClearErrors
    FileOpen $R8 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
    ${if} ${Errors}
      ; An update starts as the app closes, and the app may be saving: 30 seconds, then ask.
      ${if} $R9 < 60
        IntOp $R9 $R9 + 1
        Sleep 500
        ${if} ${isUpdated}
          Goto etherpk_check_${CHECK_ID}
        ${endIf}
        ${if} $R9 < 4
          Goto etherpk_check_${CHECK_ID}
        ${endIf}
      ${endIf}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "EtherPK is open. Close EtherPK, then choose Retry." /SD IDCANCEL IDRETRY etherpk_check_${CHECK_ID}
      SetErrorLevel 2
      Quit
    ${else}
      FileClose $R8
    ${endIf}
  ${endIf}
  !undef CHECK_ID
!macroend
