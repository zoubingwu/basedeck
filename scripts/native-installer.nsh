; Preserve the existing desktop shortcut when replacing the installer runtime.
!macro customInit
  Push "$LOCALAPPDATA\com.zoubingwu.basedeck\stable\app"
  Call CloseApp
!macroend

!macro customInstall
  IfFileExists "$DESKTOP\BaseDeck.lnk" 0 +2
  CreateShortCut "$DESKTOP\BaseDeck.lnk" "$INSTDIR\BaseDeck.exe" "" "$INSTDIR\BaseDeck.exe" 0 SW_SHOWNORMAL
!macroend
