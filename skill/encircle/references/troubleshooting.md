# Troubleshooting

**"running scripts is disabled" or "is not digitally signed"**
Windows marked the script as downloaded, or a policy blocks scripts. If the file was downloaded, the user can run `Unblock-File` on `scripts/capture.ps1` and `scripts/Overlay.cs`. If the computer is managed by a company or school, its administrator decides. Do not change the policy for them.

**"Cannot add type" or a message about language mode**
Windows is running PowerShell in a restricted mode, usually because of Smart App Control or a company policy. The capture screen cannot run there. Ask for a pasted screenshot (Win+Shift+S).

**"The handle is invalid" or an error while copying the screen**
There is no visible desktop: the computer is locked, or the agent runs as a service, over SSH or in a sandbox. Unlock the computer, or run the agent in a normal terminal.

**The keyboard does nothing**
Windows kept the keyboard in the previous window. Click or draw once on the capture screen and it works. Right-click also cancels.

**Part of the picture is black**
Some video players and banking apps block screen capture. There is no way around that here.

**The tool stopped before the user finished**
The agent's time limit was shorter than the capture. Run it again with a limit of 120 seconds or more.
