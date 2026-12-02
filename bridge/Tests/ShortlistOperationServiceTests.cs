using System.Buffers.Binary;
using FmDataBridge.Layouts;
using FmDataBridge.Mutations;
using FmDataBridge.Protocol;
using FmDataBridge.Scanning;
using FmDataBridge.Shortlists;
using FmDataBridge.Tests.Fakes;
using Xunit;

namespace FmDataBridge.Tests;

public sealed class ShortlistOperationServiceTests
{
    private const string GameVersion = "27.1";
    private const string SourceRequestId = "scan-1";
    private const uint ClubUid = 1234;
    private const int ManagerIndex = 357747;
    private const int FirstTeamIndex = 879;
    private const string ListName = "ValueScout 13 Jul 2027";
    private static readonly IFmMemoryLayout Layout = Fm27Layout.Instance;

    [Fact]
    public void Creates_a_player_shortlist_and_confirms_it_holds_exactly_the_players_sent()
    {
        var fm = new FakeFm();

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78, 90), GameVersion, fm.Reader);

        Assert.True(result.Succeeded);
        Assert.Equal(
            (ShortlistResult.Created, ListName, 0, 3, false),
            (result.Result!.Outcome, result.Result.Name, result.Result.NotFound, result.Result.OnList, result.Result.StrayListLeft));
        Assert.Equal(ManagerIndex, fm.Game.ManagerIndex);
        Assert.Equal(FirstTeamIndex, fm.Game.TeamIndex);
        Assert.Equal(new[] { fm.PersonIndex(77), fm.PersonIndex(78), fm.PersonIndex(90) }, fm.Game.PlayerLists[ListName]);
        Assert.Empty(fm.Game.PlayerLists[FakeGame.DefaultList]);
        Assert.Equal(new[] { "Senior Staff" }, fm.Game.StaffLists.Keys);
    }

    [Fact]
    public void A_taken_name_fills_the_list_fm_numbered_and_costs_the_older_list_one_player()
    {
        var fm = new FakeFm();
        fm.Game.PlayerLists[ListName] = new List<int> { 4242 };

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78), GameVersion, fm.Reader);

        Assert.Equal(
            (ShortlistResult.Created, $"{ListName} (2)", 2),
            (result.Result!.Outcome, result.Result.Name, result.Result.OnList));
        Assert.Equal(new[] { fm.PersonIndex(77), fm.PersonIndex(78) }, fm.Game.PlayerLists[$"{ListName} (2)"]);
        Assert.Equal(new[] { 4242, fm.PersonIndex(77) }, fm.Game.PlayerLists[ListName]);
    }

    [Fact]
    public void A_staff_shortlist_fm_made_instead_is_deleted_and_no_player_is_added()
    {
        var fm = new FakeFm();
        fm.Game.ShowedStaffShortlistsLast = true;

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78), GameVersion, fm.Reader);

        Assert.True(result.Succeeded);
        Assert.Equal(
            (ShortlistResult.StaffShortlist, (string?)null, 0, false),
            (result.Result!.Outcome, result.Result.Name, result.Result.OnList, result.Result.StrayListLeft));
        Assert.Equal(new[] { "Senior Staff" }, fm.Game.StaffLists.Keys);
        Assert.Equal(0, fm.Game.Adds);
    }

    [Fact]
    public void A_staff_shortlist_it_cannot_prove_is_its_own_is_reported_as_left_in_fm()
    {
        var fm = new FakeFm();
        fm.Game.ShowedStaffShortlistsLast = true;
        fm.Game.SelectsNothingOnCreate = true;

        var result = fm.Service().Execute(fm.Request(ListName, 77), GameVersion, fm.Reader);

        Assert.Equal((ShortlistResult.StaffShortlist, true), (result.Result!.Outcome, result.Result.StrayListLeft));
        Assert.Equal(new[] { "Senior Staff", ListName }, fm.Game.StaffLists.Keys);
    }

    [Fact]
    public void Players_the_live_scan_lacks_are_counted_and_left_out()
    {
        var fm = new FakeFm();

        var result = fm.Service().Execute(fm.Request(ListName, 555, 77), GameVersion, fm.Reader);

        Assert.Equal(
            (ShortlistResult.Created, 1, 1),
            (result.Result!.Outcome, result.Result.NotFound, result.Result.OnList));
        Assert.Equal(new[] { fm.PersonIndex(77) }, fm.Game.PlayerLists[ListName]);
    }

    [Fact]
    public void Sends_nothing_to_fm_when_the_live_scan_has_none_of_the_players()
    {
        var fm = new FakeFm();

        var result = fm.Service().Execute(fm.Request(ListName, 555, 556), GameVersion, fm.Reader);

        Assert.True(result.Succeeded);
        Assert.Equal((ShortlistResult.NoPlayers, 2), (result.Result!.Outcome, result.Result.NotFound));
        Assert.Equal(0, fm.Game.Calls);
    }

    [Fact]
    public void A_list_fm_did_not_fill_is_not_confirmed_and_says_how_many_it_holds()
    {
        var fm = new FakeFm();
        fm.Game.NeverAdds.Add(fm.PersonIndex(78));

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78, 90), GameVersion, fm.Reader);

        Assert.True(result.Succeeded);
        Assert.Equal(
            (ShortlistResult.NotConfirmed, ListName, 2),
            (result.Result!.Outcome, result.Result.Name, result.Result.OnList));
    }

    [Fact]
    public void A_selected_list_that_is_not_new_stops_before_any_player_is_added()
    {
        var fm = new FakeFm();
        fm.Game.PlayerLists["Targets"] = new List<int> { 4242 };
        fm.Game.SelectedPlayerList = "Targets";
        fm.Game.SelectsNothingOnCreate = true;

        var result = fm.Service().Execute(fm.Request(ListName, 77), GameVersion, fm.Reader);

        Assert.Equal(ShortlistResult.NotConfirmed, result.Result!.Outcome);
        Assert.Equal(0, fm.Game.Adds);
    }

    [Fact]
    public void Gives_up_and_deletes_its_empty_list_when_fm_has_every_name_it_tries()
    {
        var fm = new FakeFm();
        fm.Game.NamesNewListsUnexpectedly = true;

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78), GameVersion, fm.Reader);

        Assert.Equal((ShortlistResult.NameTaken, false), (result.Result!.Outcome, result.Result.StrayListLeft));
        Assert.Equal(new[] { FakeGame.DefaultList }, fm.Game.PlayerLists.Keys);
    }

    [Fact]
    public void A_failed_step_ends_the_request_with_fms_error()
    {
        var fm = new FakeFm();
        fm.Game.FailsAdds = "FM did not run the shortlist change";

        var result = fm.Service().Execute(fm.Request(ListName, 77, 78), GameVersion, fm.Reader);

        Assert.False(result.Succeeded);
        Assert.Equal(
            (ShortlistFailure.DispatchFailed, "FM did not run the shortlist change"),
            (result.Failure, result.Detail));
        Assert.Null(result.Result);
    }

    [Theory]
    [InlineData("other-scan", nameof(ShortlistFailure.SourceRequestMismatch))]
    [InlineData("other-club", nameof(ShortlistFailure.ClubNotFound))]
    [InlineData("no-shortlists", nameof(ShortlistFailure.ShortlistsUnavailable))]
    [InlineData("no-manager", nameof(ShortlistFailure.ManagerNotFound))]
    [InlineData("no-layout", nameof(ShortlistFailure.UnsupportedGameBuild))]
    public void Refuses_before_sending_anything_when_it_cannot_act_for_the_manager(string defect, string expected)
    {
        var fm = new FakeFm(withManager: defect != "no-manager");
        fm.Game.ShortlistsAvailable = defect != "no-shortlists";
        var request = new BridgeRequest
        {
            ProtocolVersion = BridgeProtocol.ProtocolVersion,
            RequestId = "shortlist-1",
            Operation = BridgeProtocol.OperationCreatePlayerShortlist,
            SourceRequestId = defect == "other-scan" ? "scan-2" : SourceRequestId,
            ClubUid = defect == "other-club" ? ClubUid + 1 : ClubUid,
            ShortlistName = ListName,
            ShortlistPlayerUids = new uint[] { 77 },
        };

        var result = fm.Service().Execute(request, defect == "no-layout" ? "28.0" : GameVersion, fm.Reader);

        Assert.False(result.Succeeded);
        Assert.Equal(expected, result.Failure.ToString());
        Assert.Null(result.Result);
        Assert.Equal(0, fm.Game.Calls);
    }

    /// <summary>
    /// Fake FM memory: the managed club with a first team (players 77 and 78) and its manager, and
    /// player 90 of another club. A shortlist takes players of any club.
    /// </summary>
    private sealed class FakeFm
    {
        private const ulong ClubAddress = 0x1000_0000;
        private const ulong TeamVectorAddress = 0x1100_0000;
        private const ulong FirstTeamAddress = 0x1200_0000;
        private const ulong SquadAddress = 0x1300_0000;
        private const ulong ManagerAddress = 0x1400_0000;
        private const ulong ManagerVtable = 0x1500_0008;
        private const ulong ManagerTypeInfo = 0x1600_0000;
        private const int HumanManagerRecordOffset = 0x440;
        private const ulong FirstPlayerBlock = 0x2000_0000;
        private const int PlayerClassOffset = 0x288;

        private readonly List<PersonCandidate> _players = new();

        public FakeFm(bool withManager = true)
        {
            var club = new byte[0x100];
            WriteUInt32(club, Layout.ObjectUidOffset, ClubUid);
            WriteUInt64(club, Layout.ClubTeamsBeginOffset, TeamVectorAddress);
            WriteUInt64(club, Layout.ClubTeamsEndOffset, TeamVectorAddress + 8);
            Reader.AddBytes(ClubAddress, club);
            Reader.AddBytes(TeamVectorAddress, BitConverter.GetBytes(FirstTeamAddress));

            var squad = new[] { AddPlayer(77), AddPlayer(78) };
            AddPlayer(90);
            var team = new byte[0x100];
            WriteUInt32(team, Layout.ObjectDatabaseIndexOffset, FirstTeamIndex);
            WriteUInt64(team, Layout.TeamSquadBeginOffset, SquadAddress);
            WriteUInt64(team, Layout.TeamSquadEndOffset, SquadAddress + (ulong)(squad.Length * 8));
            WriteUInt64(team, Layout.TeamManagerPtrOffset, withManager ? ManagerAddress : 0);
            Reader.AddBytes(FirstTeamAddress, team);
            Reader.AddBytes(SquadAddress, squad.SelectMany(player => BitConverter.GetBytes(player.BlockAddress)).ToArray());

            // The manager's person record sits 0x440 into his object; its vtable's type information
            // (MSVC: the word before the vtable points to a record whose +4 is the offset) says so.
            var manager = new byte[HumanManagerRecordOffset + 0x20];
            WriteUInt64(manager, HumanManagerRecordOffset, ManagerVtable);
            WriteUInt32(manager, HumanManagerRecordOffset + Layout.ObjectDatabaseIndexOffset, ManagerIndex);
            WriteUInt32(manager, HumanManagerRecordOffset + Layout.ObjectUidOffset, 99);
            Reader.AddBytes(ManagerAddress, manager);
            Reader.AddBytes(ManagerVtable - 8, BitConverter.GetBytes(ManagerTypeInfo));
            Reader.AddBytes(ManagerTypeInfo, new byte[] { 0, 0, 0, 0 }.Concat(BitConverter.GetBytes(HumanManagerRecordOffset)).ToArray());
        }

        public FakeMemoryReader Reader { get; } = new();

        public FakeGame Game { get; } = new();

        public int PersonIndex(uint uid) => 200_000 + (int)uid;

        public ShortlistOperationService Service()
        {
            var index = new PlayerMutationIndex();
            index.Replace(SourceRequestId, GameVersion, _players.ToArray(), new Dictionary<uint, ulong> { [ClubUid] = ClubAddress });
            return new ShortlistOperationService(new LayoutRegistry(new[] { Layout }), index, Game);
        }

        public BridgeRequest Request(string name, params uint[] playerUids) =>
            new()
            {
                ProtocolVersion = BridgeProtocol.ProtocolVersion,
                RequestId = "shortlist-1",
                Operation = BridgeProtocol.OperationCreatePlayerShortlist,
                SourceRequestId = SourceRequestId,
                ClubUid = ClubUid,
                ShortlistName = name,
                ShortlistPlayerUids = playerUids,
            };

        private PersonCandidate AddPlayer(uint uid)
        {
            var block = FirstPlayerBlock + (ulong)_players.Count * 0x1000;
            var bytes = new byte[PlayerClassOffset + 0x20];
            WriteUInt32(bytes, PlayerClassOffset + Layout.ObjectDatabaseIndexOffset, (uint)PersonIndex(uid));
            WriteUInt32(bytes, PlayerClassOffset + Layout.ObjectUidOffset, uid);
            Reader.AddBytes(block, bytes);
            var candidate = new PersonCandidate(block + PlayerClassOffset, block, uid, 120, 150, PlayerClassOffset, PersonFacet.Player);
            _players.Add(candidate);
            return candidate;
        }
    }

    /// <summary>
    /// Plays FM's shortlists as the live spike found them: a create makes a list of the kind shown
    /// last, numbers a taken name and selects the new list; an add names a player shortlist and
    /// falls to the default one; and a read that names no screen lists the staff shortlists.
    /// </summary>
    private sealed class FakeGame : IShortlistDispatcher
    {
        public const string DefaultList = "";

        public bool ShortlistsAvailable { get; set; } = true;

        public bool ShowedStaffShortlistsLast { get; set; }

        /// <summary>The create leaves the selection where it was.</summary>
        public bool SelectsNothingOnCreate { get; set; }

        /// <summary>The create names the new list something the request never tries.</summary>
        public bool NamesNewListsUnexpectedly { get; set; }

        public string? FailsAdds { get; set; }

        public HashSet<int> NeverAdds { get; } = new();

        public Dictionary<string, List<int>> PlayerLists { get; } = new() { [DefaultList] = new List<int>() };

        public Dictionary<string, List<int>> StaffLists { get; } = new() { ["Senior Staff"] = new List<int> { 1, 2 } };

        public string SelectedPlayerList { get; set; } = DefaultList;

        public string SelectedStaffList { get; set; } = "Senior Staff";

        public int? ManagerIndex { get; private set; }

        public int? TeamIndex { get; private set; }

        public int Calls { get; private set; }

        public int Adds { get; private set; }

        private Dictionary<string, List<int>> ShownLists => ShowedStaffShortlistsLast ? StaffLists : PlayerLists;

        public bool TryReadStaffShortlists(int humanManagerIndex, out StaffShortlists lists, out string? error)
        {
            Called(humanManagerIndex);
            lists = new StaffShortlists(
                StaffLists.Keys.ToArray(),
                SelectedStaffList,
                $"{StaffLists[SelectedStaffList].Count} staff");
            error = null;
            return true;
        }

        public bool TryCreateShortlist(int humanManagerIndex, string name, out string? error)
        {
            Called(humanManagerIndex);
            var given = NamesNewListsUnexpectedly ? "Shortlist 7" : name;
            for (var number = 2; ShownLists.ContainsKey(given); number++)
            {
                given = $"{name} ({number})";
            }

            ShownLists[given] = new List<int>();
            if (!SelectsNothingOnCreate)
            {
                Select(given);
            }

            error = null;
            return true;
        }

        public bool TryAddPlayers(int humanManagerIndex, string listName, IReadOnlyList<int> personIndexes, out string? error)
        {
            Called(humanManagerIndex);
            error = FailsAdds;
            if (error is not null)
            {
                return false;
            }

            Adds++;
            var list = PlayerLists.TryGetValue(listName, out var named) ? named : PlayerLists[DefaultList];
            list.AddRange(personIndexes.Where(person => !list.Contains(person) && !NeverAdds.Contains(person)));
            return true;
        }

        public bool TryReadSelectedPlayerShortlist(int humanManagerIndex, int teamIndex, out IReadOnlyList<int> personIndexes, out string? error)
        {
            Called(humanManagerIndex);
            TeamIndex = teamIndex;
            personIndexes = PlayerLists[SelectedPlayerList].ToArray();
            error = null;
            return true;
        }

        public bool TryDeleteSelectedShortlist(int humanManagerIndex, out string? error)
        {
            Called(humanManagerIndex);
            ShownLists.Remove(ShowedStaffShortlistsLast ? SelectedStaffList : SelectedPlayerList);
            Select(ShownLists.Keys.First());
            error = null;
            return true;
        }

        private void Select(string name)
        {
            if (ShowedStaffShortlistsLast)
            {
                SelectedStaffList = name;
            }
            else
            {
                SelectedPlayerList = name;
            }
        }

        private void Called(int humanManagerIndex)
        {
            ManagerIndex = humanManagerIndex;
            Calls++;
        }
    }

    private static void WriteUInt32(byte[] bytes, int offset, uint value) =>
        BinaryPrimitives.WriteUInt32LittleEndian(bytes.AsSpan(offset), value);

    private static void WriteUInt64(byte[] bytes, int offset, ulong value) =>
        BinaryPrimitives.WriteUInt64LittleEndian(bytes.AsSpan(offset), value);
}
