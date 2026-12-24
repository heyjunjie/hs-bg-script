using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("酒馆战棋助手")]
[assembly: AssemblyProduct("酒馆战棋助手")]
[assembly: AssemblyVersion("0.2.0.0")]

internal static class Launcher
{
    [STAThread]
    static int Main(string[] args)
    {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string java = Path.Combine(root, "runtime", "bin", "javaw.exe");
#if TRAINING
        bool smoke = args.Length == 1 && args[0] == "--smoke";
        string entry = "org.bgadvisor.reader.TrainingWindow" + (smoke ? " --smoke" : "");
#else
        bool smoke = false;
        string entry = "org.bgadvisor.reader.Advisor" + (args.Length == 1 && args[0] == "--stdin" ? " --stdin" : "");
#endif
        try
        {
            if (!File.Exists(java) || Directory.GetFiles(Path.Combine(root, "lib"), "reader-*.jar").Length != 1)
                throw new FileNotFoundException();
            using (Process p = Process.Start(new ProcessStartInfo {
                FileName = java, WorkingDirectory = root, UseShellExecute = false,
                Arguments = "-Dfile.encoding=UTF-8 -cp \"lib\\*\" " + entry
            }))
            {
                p.WaitForExit();
                if (p.ExitCode == 0) return 0;
            }
        }
        catch (Exception e)
        {
            if (!(e is IOException || e is System.ComponentModel.Win32Exception || e is UnauthorizedAccessException)) throw;
        }
        if (smoke) return 1;
        MessageBox.Show("启动失败，请将完整压缩包解压到本地，确认 runtime 和 lib 文件夹位于程序旁。", "酒馆战棋助手",
             MessageBoxButtons.OK, MessageBoxIcon.Warning);
        return 1;
    }
}
