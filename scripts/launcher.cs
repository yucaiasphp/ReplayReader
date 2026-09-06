using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("澄海录像阅读器")]
[assembly: AssemblyDescription("澄海3C 录像分析工作台")]
[assembly: AssemblyProduct("澄海录像阅读器")]
[assembly: AssemblyVersion("1.1.0.0")]
[assembly: AssemblyFileVersion("1.1.0.0")]

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        var appDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd(
            Path.DirectorySeparatorChar,
            Path.AltDirectorySeparatorChar
        );
        var electron = Path.Combine(appDir, "node_modules", "electron", "dist", "electron.exe");
        var packageJson = Path.Combine(appDir, "package.json");

        if (!File.Exists(electron))
        {
            MessageBox.Show(
                "未找到 Electron 运行时。\n请先在本目录打开终端，运行 npm install，再双击启动。",
                "澄海录像阅读器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return;
        }

        if (!File.Exists(packageJson))
        {
            MessageBox.Show(
                "未找到 package.json，启动器需要放在项目根目录。",
                "澄海录像阅读器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo
            {
                FileName = electron,
                Arguments = Quote(appDir),
                WorkingDirectory = appDir,
                UseShellExecute = false,
            });
        }
        catch (Exception ex)
        {
            MessageBox.Show(
                "启动失败：\n" + ex.Message,
                "澄海录像阅读器",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error
            );
        }
    }

    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }
}
