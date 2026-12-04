namespace Pos.Application.TableSessions;

public class BranchCommandRequestIdConflictException() : InvalidOperationException("Request identifier is already bound to another command.");
