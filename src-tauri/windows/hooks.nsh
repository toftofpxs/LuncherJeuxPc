; Hooks de l'installateur NSIS (voir bundle.windows.nsis.installerHooks).

; Après la désinstallation : retire l'entrée « Lancer avec Windows » que
; l'application a pu créer (sinon Windows tenterait de lancer un exe absent
; à chaque ouverture de session).
!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Gaming Hub"
!macroend
