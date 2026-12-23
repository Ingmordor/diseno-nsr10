' STRUCTURAL DESIGN - abre el programa con doble clic, sin ventana de comandos.
' Lanza electron.exe directamente (no usa cmd ni "npm run electron"); el motor Python lo arranca la propia app, oculto.
' Los mensajes van sin tildes a proposito: un .vbs se lee en ANSI y las tildes saldrian mal.
Option Explicit

Dim fso, sh, raiz, app, electron
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")

raiz = fso.GetParentFolderName(WScript.ScriptFullName)
app = raiz & "\desktop_app"
electron = app & "\node_modules\electron\dist\electron.exe"

If Not fso.FileExists(electron) Then
  MsgBox "Falta instalar el programa." & vbCrLf & vbCrLf & _
         "Ejecuta primero Preparar-entorno.bat (doble clic), en esta misma carpeta.", _
         vbExclamation, "STRUCTURAL DESIGN"
  WScript.Quit 1
End If

If Not fso.FileExists(app & "\dist\index.html") Then
  MsgBox "Falta compilar la interfaz." & vbCrLf & vbCrLf & _
         "Ejecuta Preparar-entorno.bat (doble clic), en esta misma carpeta.", _
         vbExclamation, "STRUCTURAL DESIGN"
  WScript.Quit 1
End If

' Estilo 1 (ventana normal): electron.exe es una aplicacion grafica, asi que no se abre ninguna consola.
sh.CurrentDirectory = app
sh.Run """" & electron & """ .", 1, False
