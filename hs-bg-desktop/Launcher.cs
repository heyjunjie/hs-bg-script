using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("酒馆战棋助手")]
[assembly: AssemblyProduct("酒馆战棋助手")]

internal static class Launcher
{
    // 按字节转发，保留 UTF-8 分片；每一批数据都立即送达，不能等到文件结束。
    private static void Pipe(Stream from, Stream to)
    {
        var buffer = new byte[16384];
        int count;
        while ((count = from.Read(buffer, 0, buffer.Length)) != 0)
        {
            to.Write(buffer, 0, count);
            to.Flush();
        }
    }

    private static int RunConsole(Process java)
    {
        var input = java.StandardInput.BaseStream;
        var output = java.StandardOutput.BaseStream;
        var error = java.StandardError.BaseStream;
        Task.Run(() => {
            try
            {
                using (input) Pipe(Console.OpenStandardInput(), input);
            }
            catch (IOException) { }
            catch (ObjectDisposedException) { }
        });
        var stdout = Task.Run(() => Pipe(output, Console.OpenStandardOutput()));
        var stderr = Task.Run(() => Pipe(error, Console.OpenStandardError()));
        java.WaitForExit();
        Task.WaitAll(stdout, stderr);
        return java.ExitCode;
    }

    private static string ModeArguments(string[] args)
    {
        if (args.Length == 0) return "";
        if (args[0] == "--engine" && args.Length == 2) return EngineArgument(args[1]);
        if (args[0] != "--self-check" && args[0] != "--stdio") return null;
        if (args.Length == 1) return " " + args[0];
        if (args.Length == 2 && args[1] == "--tavern") return " " + args[0] + " --tavern";
        if (args.Length != 3 || args[1] != "--engine") return null;

        string arg = EngineArgument(args[2]);
        return arg == null ? null : " " + args[0] + arg;
    }

    private static string EngineArgument(string path)
    {
        if (path.Length < 3 || path[1] != ':' || (path[2] != '\\' && path[2] != '/') ||
            path.IndexOf('"') >= 0 || !Char.IsLetter(path[0])) return null;
        path = Path.GetFullPath(path);
        if (new DriveInfo(Path.GetPathRoot(path)).DriveType == DriveType.Network || !Directory.Exists(path))
            return null;
        // Windows 参数的闭合引号前，所有尾随反斜杠都需要加倍。
        int trailing = path.Length - path.TrimEnd('\\').Length;
        return " --engine \"" + path + new String('\\', trailing) + "\"";
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool console = args.Length != 0 && args[0] != "--engine";
        string root = AppDomain.CurrentDomain.BaseDirectory;
        string java = Path.Combine(root, "runtime", "bin", console ? "java.exe" : "javaw.exe");
        try
        {
            string mode = ModeArguments(args);
            if (mode == null)
            {
                Console.Error.WriteLine("Usage: BG-Desktop [--self-check | --stdio] [--tavern | --engine <absolute-local-directory>]");
                return 64;
            }
            var options = new ProcessStartInfo {
                FileName = java, WorkingDirectory = root,
                UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = console,
                RedirectStandardOutput = console,
                RedirectStandardError = console,
                Arguments = "-Dfile.encoding=UTF-8 -Dstdout.encoding=UTF-8 -Dstderr.encoding=UTF-8 " +
                    "-cp \"lib\\*\" org.bgadvisor.desktop.DesktopHost" + mode
            };
            using (var child = Process.Start(options))
            {
                if (console) return RunConsole(child);
                child.WaitForExit();
                if (child.ExitCode != 0)
                    MessageBox.Show("桌面宿主退出，退出码 " + child.ExitCode, "酒馆战棋助手",
                        MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return child.ExitCode;
            }
        }
        catch (Exception failure)
        {
            if (console) Console.Error.WriteLine("BG-Desktop: " + failure.Message);
            else MessageBox.Show("启动失败。请完整解压便携包。\n" + failure.Message, "酒馆战棋助手",
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}
