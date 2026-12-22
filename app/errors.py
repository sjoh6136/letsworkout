class RoutineProgressSaveError(RuntimeError):
    pass


class RoutineProgressConflictError(RoutineProgressSaveError):
    pass


class SettingsSaveError(RuntimeError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
