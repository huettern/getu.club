package ch.getu.app.logic

// v2 value sets are plain strings that grow without a new app version (open value sets, api/v2 `info`); these are the values the app acts on.
object Role { const val coach = "coach"; const val head_coach = "head_coach"; const val club_admin = "club_admin"; const val js_coach = "js_coach"; const val participant = "participant" }
object Feature { const val trainingsplan = "trainingsplan"; const val attendance = "attendance"; const val elements = "elements"; const val lists = "lists" }
object AttendanceKind { const val Training = "Training"; const val Wettkampf = "Wettkampf"; const val Trainingstag = "Trainingstag"; const val Lagertag = "Lagertag" }
object AbsenceKind { const val A = "A"; const val E = "E"; const val P = "P" }
object TrainingStatus { const val planned = "planned"; const val cancelled = "cancelled" }
object TrainingColor { const val petrol = "petrol"; const val slate = "slate"; const val plum = "plum" }
object SlotOrigin { const val regular = "regular" }
object CoachFunction { const val leiter = "leiter" }
object FeedbackKind { const val bug = "bug"; const val idea = "idea"; const val question = "question" }
object ClubStatus { const val suspended = "suspended" }
object ListKind { const val routine = "routine"; const val list = "list" }
object Env { const val dev = "dev"; const val test = "test" }
