using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace CandsOptimizer
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            try
            {
                string appDir = AppDomain.CurrentDomain.BaseDirectory;
                Directory.SetCurrentDirectory(appDir);

                string nodePath = FindNode();
                if (string.IsNullOrEmpty(nodePath) || !File.Exists(nodePath))
                {
                    MessageBox.Show(
                        "Node.js no se encontro instalado en el equipo.\nPor favor instala Node.js (https://nodejs.org) para ejecutar Cands Optimizer.",
                        "Cands Optimizer - Dependencia Requerida",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                    return;
                }

                string edgePath = FindBrowser();
                if (string.IsNullOrEmpty(edgePath) || !File.Exists(edgePath))
                {
                    MessageBox.Show(
                        "No se encontro Microsoft Edge ni Google Chrome para mostrar la ventana de la aplicacion.",
                        "Cands Optimizer - Error",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                    return;
                }

                string token = GenerateToken();
                int port = GetAvailablePort(54321);

                // Launch Node backend server completely silent (no cmd window)
                ProcessStartInfo serverPsi = new ProcessStartInfo
                {
                    FileName = nodePath,
                    Arguments = string.Format("src/server.js {0} {1}", port, token),
                    WorkingDirectory = appDir,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    WindowStyle = ProcessWindowStyle.Hidden
                };

                Process serverProcess = null;
                try
                {
                    serverProcess = Process.Start(serverPsi);
                }
                catch (Exception ex)
                {
                    MessageBox.Show("Error iniciando el motor de Cands Optimizer: " + ex.Message, "Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
                    return;
                }

                string appUrl = string.Format("http://127.0.0.1:{0}/?token={1}", port, token);
                WaitForServer(appUrl, 10000);

                // Dedicated isolated user data profile for Cands Optimizer
                string localApp = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
                string profileDir = Path.Combine(localApp, "CandsOptimizer", "Profile");
                if (!Directory.Exists(profileDir))
                {
                    Directory.CreateDirectory(profileDir);
                }

                // Launch browser in standalone desktop application mode (--app)
                string args = string.Format("--app=\"{0}\" --window-size=1340,860 --user-data-dir=\"{1}\" --app-id=CandsOptimizer --disable-features=TranslateUI", appUrl, profileDir);

                ProcessStartInfo browserPsi = new ProcessStartInfo
                {
                    FileName = edgePath,
                    Arguments = args,
                    UseShellExecute = false
                };

                Process browserProcess = Process.Start(browserPsi);
                if (browserProcess != null)
                {
                    browserProcess.WaitForExit();
                }

                // Shutdown background server when application window is closed
                try
                {
                    if (serverProcess != null && !serverProcess.HasExited)
                    {
                        serverProcess.Kill();
                    }
                }
                catch {}
            }
            catch (Exception ex)
            {
                MessageBox.Show("Error inesperado en Cands Optimizer: " + ex.ToString(), "Error", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        static string FindNode()
        {
            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), "nodejs", "node.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "node.exe")
            };

            foreach (string path in candidates)
            {
                if (File.Exists(path)) return path;
            }

            // Search PATH
            string pathEnv = Environment.GetEnvironmentVariable("PATH") ?? "";
            foreach (string dir in pathEnv.Split(';'))
            {
                try
                {
                    string trimmed = dir.Trim();
                    if (!string.IsNullOrEmpty(trimmed) && Directory.Exists(trimmed))
                    {
                        string full = Path.Combine(trimmed, "node.exe");
                        if (File.Exists(full)) return full;
                    }
                }
                catch {}
            }
            return null;
        }

        static string FindBrowser()
        {
            string[] candidates = new string[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"),
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
            };

            foreach (string path in candidates)
            {
                if (File.Exists(path)) return path;
            }
            return null;
        }

        static string GenerateToken()
        {
            byte[] bytes = new byte[32];
            using (RNGCryptoServiceProvider rng = new RNGCryptoServiceProvider())
            {
                rng.GetBytes(bytes);
            }
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < bytes.Length; i++)
            {
                sb.Append(bytes[i].ToString("x2"));
            }
            return sb.ToString();
        }

        static int GetAvailablePort(int defaultPort)
        {
            try
            {
                TcpListener l = new TcpListener(IPAddress.Loopback, defaultPort);
                l.Start();
                l.Stop();
                return defaultPort;
            }
            catch
            {
                TcpListener l = new TcpListener(IPAddress.Loopback, 0);
                l.Start();
                int port = ((IPEndPoint)l.LocalEndpoint).Port;
                l.Stop();
                return port;
            }
        }

        static void WaitForServer(string url, int timeoutMs)
        {
            int elapsed = 0;
            while (elapsed < timeoutMs)
            {
                try
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(url);
                    req.Timeout = 1000;
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    {
                        if (resp.StatusCode == HttpStatusCode.OK) return;
                    }
                }
                catch
                {
                    Thread.Sleep(200);
                    elapsed += 200;
                }
            }
        }
    }
}
