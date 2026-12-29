// macOS lets a program of our own ask for access to Documents, but refuses Apple's python3 without asking.
// So Chrome starts this program, and it runs the helper script as its child, which shares its access.
#include <spawn.h>
#include <stdio.h>
#include <sys/wait.h>

extern char **environ;

int main(void) {
  char *arguments[] = {"/usr/bin/python3", "-I", SCRIPT, NULL};
  pid_t child;
  int status;
  if (posix_spawn(&child, arguments[0], NULL, NULL, arguments, environ) != 0) {
    perror(arguments[0]);
    return 1;
  }
  if (waitpid(child, &status, 0) < 0) return 1;
  return WIFEXITED(status) ? WEXITSTATUS(status) : 1;
}
