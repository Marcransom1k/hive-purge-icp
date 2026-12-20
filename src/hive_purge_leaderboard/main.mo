// Hive Purge — on-chain leaderboard (Motoko), local ICP prototype.
// Run metrics mirror the game's own "best descent" record (localStorage "hive-purge-best"):
//   stage (1..4: Ash Gates, Blood Chapel, Choir Gullet, Vent Heart), wave reached, horrors felled (kills).
// The canister computes the score itself so clients cannot submit an arbitrary score.
import Nat "mo:base/Nat";
import Int "mo:base/Int";
import Text "mo:base/Text";
import Char "mo:base/Char";
import Array "mo:base/Array";
import Time "mo:base/Time";
import Principal "mo:base/Principal";

persistent actor HivePurgeLeaderboard {

  public type Entry = {
    rank : Nat;
    callsign : Text;
    score : Nat;
    stage : Nat;
    stageName : Text;
    wave : Nat;
    kills : Nat;
    timestampNs : Int;
    submitter : Principal;
  };

  type Stored = {
    callsign : Text;
    score : Nat;
    stage : Nat;
    wave : Nat;
    kills : Nat;
    timestampNs : Int;
    submitter : Principal;
  };

  public type SubmitResult = {
    #ok : { entry : Entry; improved : Bool; totalRuns : Nat };
    #err : Text;
  };

  // ---- bounds ----
  transient let MAX_CALLSIGN : Nat = 16;
  transient let MIN_CALLSIGN : Nat = 2;
  transient let MAX_WAVE : Nat = 999;
  transient let MAX_KILLS : Nat = 100_000;
  transient let MAX_STAGE : Nat = 4;
  transient let MAX_LIMIT : Nat = 50;
  transient let KEEP_BEST : Nat = 500;          // best entry per principal retained (stable size bound)
  transient let COOLDOWN_NS : Int = 5_000_000_000; // 5 s between submissions per principal

  transient let STAGE_NAMES : [Text] = ["Ash Gates", "Blood Chapel", "Choir Gullet", "Vent Heart"];

  // ---- stable state (survives canister upgrades) ----
  stable var best : [Stored] = [];
  stable var totalRuns : Nat = 0;
  stable var lastSubmit : [(Principal, Int)] = [];

  func stageName(stage : Nat) : Text {
    if (stage >= 1 and stage <= STAGE_NAMES.size()) STAGE_NAMES[stage - 1] else "Unknown";
  };

  // Same ordering the game uses for its local best: deepest stage, then wave; kills break ties.
  func scoreOf(stage : Nat, wave : Nat, kills : Nat) : Nat {
    stage * 1_000_000 + wave * 1_000 + Nat.min(kills, 999);
  };

  func better(a : Stored, b : Stored) : Bool {
    if (a.score != b.score) { a.score > b.score } else { a.timestampNs < b.timestampNs }; // earlier submission ranks first on ties
  };

  func isAllowedChar(c : Char) : Bool {
    let n = Char.toNat32(c);
    (n >= 48 and n <= 57) or (n >= 65 and n <= 90) or (n >= 97 and n <= 122)
      or n == 32 or n == 45 or n == 95 or n == 46; // space - _ .
  };

  // Trim, drop disallowed characters (markup, control chars, emoji), collapse runs of spaces, cap length.
  func sanitizeCallsign(raw : Text) : Text {
    var out : [Char] = [];
    var pendingSpace = false;
    var inTag = false;
    for (c in raw.chars()) {
      // Drop markup tags wholesale (e.g. "<b>"), so tag names never leak into the callsign.
      if (c == '<') { inTag := true };
      if (inTag) { if (c == '>') inTag := false } else if (c == '>') {} else
      if (isAllowedChar(c)) {
        if (c == ' ') {
          if (out.size() > 0) pendingSpace := true;
        } else {
          if (pendingSpace and out.size() < MAX_CALLSIGN) out := Array.append(out, [' ']);
          pendingSpace := false;
          if (out.size() < MAX_CALLSIGN) out := Array.append(out, [c]);
        };
      };
    };
    Text.fromArray(out);
  };

  func sorted(xs : [Stored]) : [Stored] {
    Array.sort(xs, func(a, b) { if (better(a, b)) { #less } else if (better(b, a)) { #greater } else { #equal } });
  };

  func toEntry(s : Stored, rank : Nat) : Entry {
    {
      rank; callsign = s.callsign; score = s.score; stage = s.stage; stageName = stageName(s.stage);
      wave = s.wave; kills = s.kills; timestampNs = s.timestampNs; submitter = s.submitter;
    };
  };

  func indexOfPrincipal(xs : [Stored], who : Principal) : ?Nat {
    var i = 0;
    for (s in xs.vals()) { if (s.submitter == who) return ?i; i += 1 };
    null;
  };

  func rankOf(xs : [Stored], who : Principal) : Nat {
    switch (indexOfPrincipal(xs, who)) { case (?i) i + 1; case null 0 };
  };

  public shared ({ caller }) func submitScore(callsign : Text, stage : Nat, wave : Nat, kills : Nat) : async SubmitResult {
    if (Principal.isAnonymous(caller)) return #err("Anonymous submissions are not accepted.");
    if (stage < 1 or stage > MAX_STAGE) return #err("Stage must be between 1 and 4.");
    if (wave < 1 or wave > MAX_WAVE) return #err("Wave must be between 1 and 999.");
    if (kills > MAX_KILLS) return #err("Kills out of range.");
    let name = sanitizeCallsign(callsign);
    if (name.size() < MIN_CALLSIGN) return #err("Callsign needs 2-16 letters, digits, spaces, - _ or .");

    let now = Time.now();
    switch (Array.find(lastSubmit, func((p, _)) { p == caller })) {
      case (?(_, t)) { if (now - t < COOLDOWN_NS) return #err("Too fast. Wait a few seconds before submitting again.") };
      case null {};
    };
    lastSubmit := Array.append(
      Array.filter(lastSubmit, func((p, t)) { p != caller and now - t < 3_600_000_000_000 }),
      [(caller, now)]
    );

    totalRuns += 1;
    let run : Stored = { callsign = name; score = scoreOf(stage, wave, kills); stage; wave; kills; timestampNs = now; submitter = caller };

    var improved = true;
    switch (Array.find(best, func(s) { s.submitter == caller })) {
      case (?prev) {
        // Keep the principal's best run; a weaker run still renames the callsign and counts as a run.
        if (run.score > prev.score) {
          best := Array.map(best, func(s) { if (s.submitter == caller) run else s });
        } else {
          improved := false;
          best := Array.map(best, func(s) { if (s.submitter == caller) { { callsign = name; score = s.score; stage = s.stage; wave = s.wave; kills = s.kills; timestampNs = s.timestampNs; submitter = s.submitter } } else s });
        };
      };
      case null { best := Array.append(best, [run]) };
    };
    var board = sorted(best);
    if (board.size() > KEEP_BEST) board := Array.take(board, KEEP_BEST);
    best := board;

    let kept = switch (Array.find(board, func(s) { s.submitter == caller })) { case (?s) s; case null run };
    #ok({ entry = toEntry(kept, rankOf(board, caller)); improved; totalRuns });
  };

  public query func getTopScores(limit : Nat) : async [Entry] {
    let board = sorted(best);
    let n = Nat.min(Nat.min(limit, MAX_LIMIT), board.size());
    Array.tabulate(n, func(i) { toEntry(board[i], i + 1) });
  };

  public query func getTotalRuns() : async Nat { totalRuns };

  public query func getBestFor(who : Principal) : async ?Entry {
    let board = sorted(best);
    switch (indexOfPrincipal(board, who)) { case (?i) ?(toEntry(board[i], i + 1)); case null null };
  };

  public query func getStats() : async { players : Nat; totalRuns : Nat; scoring : Text } {
    { players = best.size(); totalRuns; scoring = "score = stage*1000000 + wave*1000 + min(kills, 999)" };
  };
};

