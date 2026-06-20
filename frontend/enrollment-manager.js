/* ============================================================
   LectureCast — enrollment-manager.js
   Enrollment system: check student access, add enrollments, list classes
   ============================================================ */

var db = window.LectureCastFirebase.db;
var Collections = window.LectureCastFirebase.Collections;

var EnrollmentManager = {
  
  /**
   * CHECK: Is student enrolled in this class?
   * Returns: true/false
   */
  isEnrolled: async function(studentId, roomId) {
    try {
      var snap = await db
        .collection(Collections.ROOMS)
        .doc(roomId)
        .collection('enrollments')
        .doc(studentId)
        .get();
      
      var enrolled = snap.exists && snap.data().status === 'active';
      console.log(`[Enrollment] Student ${studentId} in room ${roomId}: ${enrolled}`);
      return enrolled;
    } catch(e) {
      console.error('Enrollment check failed:', e);
      return false;
    }
  },

  /**
   * GET: List all classes student is enrolled in
   * Returns: Array of class objects
   */
  getStudentClasses: async function(studentId) {
    try {
      var rooms = [];
      
      // Query: Find all enrollments for this student
      var enrollmentSnap = await db
        .collectionGroup('enrollments')
        .where('studentId', '==', studentId)
        .where('status', '==', 'active')
        .get();

      // For each enrollment, get the room details
      for (var doc of enrollmentSnap.docs) {
        var roomRef = doc.ref.parent.parent; // Navigate up to room
        var roomSnap = await roomRef.get();
        
        if (roomSnap.exists) {
          var roomData = roomSnap.data();
          roomData.id = roomSnap.id;
          roomData.enrolledAt = doc.data().enrolledAt;
          rooms.push(roomData);
        }
      }

      console.log(`[Enrollment] Found ${rooms.length} classes for student ${studentId}`);
      return rooms;
    } catch(e) {
      console.error('Get student classes failed:', e);
      return [];
    }
  },

  /**
   * ADD: Enroll student in a class
   * Called by: Lecturer adding students manually
   */
  enrollStudent: async function(studentId, roomId) {
    try {
      var already = await this.isEnrolled(studentId, roomId);
      if (already) {
        throw new Error('Student already enrolled');
      }

      await db
        .collection(Collections.ROOMS)
        .doc(roomId)
        .collection('enrollments')
        .doc(studentId)
        .set({
          studentId: studentId,
          status: 'active',
          enrolledAt: window.LectureCastFirebase.serverTimestamp(),
        });

      console.log(`[Enrollment] Enrolled ${studentId} in ${roomId}`);
      return true;
    } catch(e) {
      console.error('Enrollment add failed:', e);
      throw e;
    }
  },

  /**
   * ADD (by code): Student self-enrolls using room code
   * Called by: Student entering enrollment code
   */
  enrollByCode: async function(studentId, code) {
    try {
      // Find room by code
      var roomSnap = await db
        .collection(Collections.ROOMS)
        .where('code', '==', code)
        .limit(1)
        .get();

      if (roomSnap.empty) {
        throw new Error('Room code not found');
      }

      var roomId = roomSnap.docs[0].id;
      
      // Check if already enrolled
      var already = await this.isEnrolled(studentId, roomId);
      if (already) {
        return { success: true, message: 'Already enrolled', roomId: roomId };
      }

      // Enroll
      await this.enrollStudent(studentId, roomId);
      
      return { success: true, message: 'Enrolled successfully', roomId: roomId };
    } catch(e) {
      console.error('Enrollment by code failed:', e);
      throw e;
    }
  },

  /**
   * DROP: Remove student from class
   */
  dropClass: async function(studentId, roomId) {
    try {
      await db
        .collection(Collections.ROOMS)
        .doc(roomId)
        .collection('enrollments')
        .doc(studentId)
        .update({
          status: 'dropped',
          droppedAt: window.LectureCastFirebase.serverTimestamp(),
        });

      console.log(`[Enrollment] Dropped ${studentId} from ${roomId}`);
      return true;
    } catch(e) {
      console.error('Drop class failed:', e);
      throw e;
    }
  },

  /**
   * GET: List all students in a class
   * Called by: Lecturer viewing class roster
   */
  getClassStudents: async function(roomId) {
    try {
      var students = [];
      
      var snap = await db
        .collection(Collections.ROOMS)
        .doc(roomId)
        .collection('enrollments')
        .where('status', '==', 'active')
        .get();

      for (var doc of snap.docs) {
        var studentId = doc.data().studentId;
        var studentSnap = await db
          .collection(Collections.USERS)
          .doc(studentId)
          .get();

        if (studentSnap.exists) {
          var studentData = studentSnap.data();
          studentData.uid = studentId;
          studentData.enrolledAt = doc.data().enrolledAt;
          students.push(studentData);
        }
      }

      console.log(`[Enrollment] Found ${students.length} students in ${roomId}`);
      return students;
    } catch(e) {
      console.error('Get class students failed:', e);
      return [];
    }
  },

  /**
   * Helper: Get room by code
   */
  getRoomByCode: async function(code) {
    try {
      var snap = await db
        .collection(Collections.ROOMS)
        .where('code', '==', code)
        .limit(1)
        .get();

      return snap.empty ? null : { id: snap.docs[0].id, ...snap.docs[0].data() };
    } catch(e) {
      console.error('Get room by code failed:', e);
      return null;
    }
  },
};

window.EnrollmentManager = EnrollmentManager;
